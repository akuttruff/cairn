import { chatText, chooseModel, extractJson } from './research.ts'
import { LABEL_TIMEOUT_MS } from './label.ts'
import type { Food, RecipeIngredient, RecipeReading, Settings } from '../src/types.ts'

/**
 * Reading a recipe from a photo (a cookbook page, a card, a screenshot): a
 * vision model in LM Studio lists the ingredients with a weight for each,
 * then each is matched against USDA's generic foods. Nothing is saved here:
 * the Recipe tab shows every ingredient, its match and its grams for a person
 * to put right before the recipe goes into My foods. The weights are the
 * model's estimates from the amounts ("1 medium onion" is about 110 g), and a
 * database match can be the wrong food -- which is why each one is shown.
 */

export const RECIPE_MAX_TOKENS = 2500
/** More than any recipe has; a page of something else read as ingredients is cut off here. */
export const RECIPE_MAX_INGREDIENTS = 40
/** The database matches kept per ingredient, so another can be picked without searching again. */
const MATCHES = 5
/** USDA is asked about this many ingredients at once, to stay inside its rate limit. */
const AT_ONCE = 4

export const RECIPE_PROMPT = [
  'You read recipes. The image is a recipe (a photo of a cookbook page, a recipe card, or a screenshot). Reply with ONLY',
  'a JSON object -- no prose before or after:',
  '{"name": string|null, "servings": number|null,',
  ' "ingredients": [{"text": string, "food": string, "grams": number|null}], "note": string|null}',
  'Rules:',
  '- One item per ingredient, in the recipe\'s order. "text" is the line as written ("2 cups rolled oats").',
  '- "food" is the ingredient as a plain food-database search, without amounts or brands: "rolled oats", "olive oil",',
  '  "yellow onion", "chicken breast", "whole milk". Name the form used (dry pasta, canned chickpeas, raw rice).',
  '- "grams" is your best estimate of the weight of that amount, as the recipe uses it (dry or raw if it says so):',
  '  1 cup flour is about 125 g, 1 cup rolled oats 80 g, 1 tbsp oil 14 g, 1 medium onion 110 g, 1 large egg 50 g.',
  '  Use null when there is no amount to go on ("salt to taste", "oil for frying").',
  '- Skip water and anything only for garnish with no amount.',
  '- "servings" is how many the recipe says it serves or makes; null if it does not say. Never invent it.',
  '- "name" is the recipe\'s title if shown; otherwise null.',
  '- "note" is for anything worth a second look (an amount that was hard to read, a sub-recipe). Otherwise null.',
  '- If the image is not a recipe, reply {"name": null, "servings": null, "ingredients": [], "note": "what it shows instead"}.',
].join('\n')

const str = (v: unknown, max = 200): string | null =>
  (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

const positive = (v: unknown, max: number): number | null =>
  (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 10) / 10 : null)

/** The recipe the model's JSON describes, before matching: null when it found no ingredients. */
export function toRecipe(data: unknown): { name: string | null; servings: number | null; ingredients: { text: string; food: string; grams: number | null }[]; note: string | null } | null {
  const obj = (data && typeof data === 'object' ? data : {}) as { name?: unknown; servings?: unknown; ingredients?: unknown; note?: unknown }
  const ingredients = (Array.isArray(obj.ingredients) ? obj.ingredients : [])
    .map((i) => {
      const it = (i && typeof i === 'object' ? i : {}) as { text?: unknown; food?: unknown; grams?: unknown }
      const text = str(it.text)
      const food = str(it.food, 100) ?? text
      return text && food ? { text, food, grams: positive(it.grams, 5_000) } : null
    })
    .filter((i): i is { text: string; food: string; grams: number | null } => i != null)
    .slice(0, RECIPE_MAX_INGREDIENTS)
  if (!ingredients.length) return null
  const servings = positive(obj.servings, 100)
  return { name: str(obj.name), servings: servings ? Math.round(servings) || 1 : null, ingredients, note: str(obj.note, 500) }
}

/** Searches a food database for one ingredient: USDA's generic foods, best first. */
export type IngredientSearch = (query: string) => Promise<Food[]>

/** Words for a food in a form a recipe rarely means unless it says so. */
const PROCESSED = ['dehydrated', 'dried', 'babyfood', 'baby', 'toddler', 'powder', 'powdered', 'freeze', 'condensed', 'frozen', 'fast', 'restaurant', 'mayonnaise', 'bread', 'imitation', 'formulated']

/** Lowercase words, with a plain plural made singular ("tomatoes" → "tomato", "carrots" → "carrot"). */
export function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z]+/).filter(Boolean)
    .map((w) => (w.endsWith('oes') ? w.slice(0, -2) : w.endsWith('s') && !w.endsWith('ss') && w.length > 3 ? w.slice(0, -1) : w))
}

/**
 * USDA's own order puts "Carrot, dehydrated" ahead of "Carrots, raw" for
 * "carrot". Rank instead by the food itself -- the ingredient's last word,
 * "cumin" in "ground cumin" -- then its other words, then against a processed
 * form or a blend the recipe didn't ask for, then for raw (a recipe's amounts
 * are of the raw food unless it says), then for the shorter name: the plainer
 * food. Ties keep USDA's order.
 */
export function rankMatches(query: string, foods: Food[]): Food[] {
  const all = words(query)
  const head = all.at(-1)
  const q = new Set(all)
  const score = (f: Food): number => {
    const name = words(f.name)
    const others = [...q].filter((w) => w !== head && name.includes(w)).length
    const processed = name.filter((w) => PROCESSED.includes(w) && !q.has(w)).length
    const blend = name.includes('and') && !q.has('and') ? 1 : 0
    const raw = name.includes('raw') ? 1 : 0
    return (head && name.includes(head) ? 300 : 0) + others * 100 - processed * 60 - blend * 30 + raw * 10 - name.length
  }
  return foods.map((f, i) => ({ f, i, s: score(f) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.f)
}

/** The ingredient's foods, ranked; with none found, asked again with fewer words ("canned diced tomatoes" → "diced tomatoes" → "tomatoes"). */
async function find(query: string, search: IngredientSearch): Promise<Food[]> {
  const parts = query.trim().split(/\s+/)
  for (let start = 0; start < parts.length; start++) {
    const q = parts.slice(start).join(' ')
    if (q.length < 2) break
    const found = (await search(q).catch(() => [] as Food[])).filter((f) => f.per100g)
    if (found.length) return rankMatches(query, found)
  }
  return []
}

/** Each ingredient with its database matches, a few at a time. A failed search leaves that one unmatched. */
export async function matchIngredients(
  ingredients: { text: string; food: string; grams: number | null }[],
  search: IngredientSearch,
): Promise<RecipeIngredient[]> {
  const out: RecipeIngredient[] = []
  for (let i = 0; i < ingredients.length; i += AT_ONCE) {
    const batch = ingredients.slice(i, i + AT_ONCE)
    const found = await Promise.all(batch.map((ing) => find(ing.food, search)))
    batch.forEach((ing, k) => {
      out.push({ text: ing.text, query: ing.food, grams: ing.grams, matches: found[k]!.slice(0, MATCHES) })
    })
  }
  return out
}

/** Read one recipe image with the label model (else whichever vision model LM Studio has), then match it. */
export async function readRecipe(image: string, settings: Settings, search: IngredientSearch, fetchImpl: typeof fetch, abort?: AbortSignal): Promise<RecipeReading> {
  const signal = AbortSignal.any([AbortSignal.timeout(LABEL_TIMEOUT_MS), ...(abort ? [abort] : [])])
  const { model, reasoning } = await chooseModel(settings, fetchImpl, signal, settings.labelModel, true)
  const body: Record<string, unknown> = {
    model,
    system_prompt: RECIPE_PROMPT,
    input: [
      { type: 'text', content: 'Read this recipe.' },
      { type: 'image', data_url: image },
    ],
    max_output_tokens: RECIPE_MAX_TOKENS,
  }
  if (reasoning) body.reasoning = reasoning
  const text = await chatText(settings, body, fetchImpl, signal)
  const recipe = toRecipe(extractJson(text))
  if (!recipe) {
    const why = str((extractJson(text) as { note?: unknown } | null)?.note, 200)
    throw new Error(why ? `Couldn't read a recipe there: ${why}` : "Couldn't read a recipe in that picture. Try a closer, straighter shot of the ingredients.")
  }
  const reading: RecipeReading = {
    name: recipe.name,
    servings: recipe.servings,
    ingredients: await matchIngredients(recipe.ingredients, search),
    model,
  }
  if (recipe.note) reading.note = recipe.note
  return reading
}
