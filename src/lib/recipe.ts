import { NUTRIENTS } from '../types.ts'
import type { Food, Nutrients, RecipeIngredient } from '../types.ts'
import { sumNutrients } from './nutrition.ts'
import { multiply } from './units.ts'
import { parseNum } from './format.ts'

/** One ingredient as the Recipe tab edits it: the weight as typed, and which match is used (-1: left out). */
export interface RecipeRow extends RecipeIngredient {
  gramsText: string
  pick: number
}

export const rowOf = (i: RecipeIngredient): RecipeRow => ({
  ...i, gramsText: i.grams == null ? '' : String(i.grams), pick: i.matches.length ? 0 : -1,
})

/** The food a row counts as, and its weight; null when it isn't counted (left out, unmatched, or no weight). */
export function counted(row: RecipeRow): { food: Food; grams: number } | null {
  const food = row.pick >= 0 ? row.matches[row.pick] : undefined
  const grams = parseNum(row.gramsText)
  if (!food?.per100g || grams == null || grams <= 0 || grams > 5_000) return null
  return { food, grams }
}

/** What one row adds to the recipe, or null when it isn't counted. */
export function rowNutrients(row: RecipeRow): Nutrients | null {
  const c = counted(row)
  return c ? multiply(c.food.per100g!, c.grams / 100) : null
}

/** The whole recipe: its nutrients and weight, from the rows that count. */
export function recipeTotal(rows: RecipeRow[]): { nutrients: Nutrients; grams: number; counted: number } {
  const parts = rows.map((r) => ({ c: counted(r), n: rowNutrients(r) })).filter((p) => p.c && p.n)
  return {
    nutrients: sumNutrients(parts.map((p) => p.n!)),
    grams: Math.round(parts.reduce((s, p) => s + p.c!.grams, 0)),
    counted: parts.length,
  }
}

/**
 * The recipe as a food for My foods: per 100 g from the total weight, with
 * one serving the total split `servings` ways. Its note lists what went in,
 * so the numbers can be traced back to the ingredients they came from.
 */
export function recipeFood(name: string, servings: number, rows: RecipeRow[]): Food | null {
  const { nutrients, grams } = recipeTotal(rows)
  if (grams <= 0 || nutrients.calories == null || servings < 1) return null
  const per100g = {} as Nutrients
  const perServing = {} as Nutrients
  for (const k of NUTRIENTS) {
    const v = nutrients[k]
    per100g[k] = v == null ? null : Math.round((v * 1000) / grams) / 10
    perServing[k] = v == null ? null : Math.round((v * 10) / servings) / 10
  }
  const serving = Math.round((grams / servings) * 10) / 10
  const used = rows.map((r) => ({ r, c: counted(r) })).filter((x) => x.c).map(({ r, c }) => `${r.text} (${c!.grams} g ${c!.food.name})`)
  return {
    id: '',
    name: name.trim(),
    source: 'custom',
    per100g,
    servings: [{ label: '1 serving', grams: serving }],
    perServing: { label: '1 serving', grams: serving, nutrients: perServing },
    note: `From a recipe, ${servings} ${servings === 1 ? 'serving' : 'servings'}: ${used.join('; ')}`.slice(0, 1000),
  }
}
