import { describe, it, expect, vi } from 'vitest'
import { matchIngredients, rankMatches, readRecipe, toRecipe, RECIPE_MAX_INGREDIENTS } from './recipe.ts'
import type { Food, Settings } from '../src/types.ts'

const SETTINGS = { lmStudioUrl: 'http://127.0.0.1:1234', lmStudioToken: 't', researchModel: 'text/model', notesModel: '', labelModel: '' } as Settings
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

function lmStudio(reply: string) {
  const calls: { url: string; body?: Record<string, unknown> }[] = []
  const models = [{ type: 'llm', key: 'eyes/model', loaded_instances: [{ id: 'eyes/model' }], capabilities: { vision: true } }]
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith('/api/v1/models')) return new Response(JSON.stringify({ models }), { status: 200 })
    const enc = new TextEncoder()
    return new Response(new ReadableStream({ start(c) {
      for (const e of [{ type: 'message.delta', content: reply }, { type: 'chat.end' }]) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
      c.close()
    } }), { status: 200 })
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const food = (name: string, calories: number | null = 100): Food => ({
  id: `usda:${name}`, name, source: 'usda',
  per100g: calories == null ? undefined : { calories, protein: 1, fat: 1, carbs: 1, fiber: 1 },
  ...(calories == null ? { perServing: { label: '1', grams: null, nutrients: { calories: 1, protein: 0, fat: 0, carbs: 0, fiber: 0 } } } : {}),
})

describe('reading a recipe', () => {
  it('keeps each ingredient with its weight, and leaves unknown weights and servings unguessed', () => {
    expect(toRecipe({
      name: 'Oatmeal', servings: 2,
      ingredients: [
        { text: '1 cup rolled oats', food: 'rolled oats', grams: 80 },
        { text: 'salt to taste', food: 'salt', grams: null },
        { text: 'a pinch', grams: -3 }, // no food word: its text is searched
        { food: 'nothing to show' }, // no line: dropped
      ],
      note: null,
    })).toEqual({
      name: 'Oatmeal', servings: 2, note: null,
      ingredients: [
        { text: '1 cup rolled oats', food: 'rolled oats', grams: 80 },
        { text: 'salt to taste', food: 'salt', grams: null },
        { text: 'a pinch', food: 'a pinch', grams: null },
      ],
    })
  })

  it('is nothing without ingredients, and caps a page that is not a recipe', () => {
    expect(toRecipe({ ingredients: [], note: 'a menu' })).toBeNull()
    expect(toRecipe('garbage')).toBeNull()
    const many = Array.from({ length: 60 }, (_, i) => ({ text: `item ${i}`, food: `item ${i}`, grams: 10 }))
    expect(toRecipe({ ingredients: many })!.ingredients).toHaveLength(RECIPE_MAX_INGREDIENTS)
  })

  it('matches each ingredient, keeping only foods with per-100 g numbers, and survives a failed search', async () => {
    const search = vi.fn(async (q: string) => {
      if (q === 'broken') throw new Error('USDA down')
      return [food(`${q} A`), food(`${q} by the serving`, null), food(`${q} B`)]
    })
    const out = await matchIngredients([
      { text: '1 cup oats', food: 'oats', grams: 80 },
      { text: 'x', food: 'broken', grams: 5 },
    ], search)
    expect(out.map((i) => [i.query, i.grams, i.matches.map((m) => m.name)])).toEqual([
      ['oats', 80, ['oats A', 'oats B']],
      ['broken', 5, []],
    ])
  })

  it('ranks the plain food first, not the order USDA gives', () => {
    const top = (q: string, names: string[]) => rankMatches(q, names.map((n) => food(n)))[0]!.name
    expect(top('carrot', ['Carrot, dehydrated', 'Carrots, raw', 'Babyfood, carrots, toddler'])).toBe('Carrots, raw')
    expect(top('ground cumin', ['Bison, ground, raw', 'Flaxseed, ground', 'Spices, cumin seed'])).toBe('Spices, cumin seed')
    expect(top('olive oil', ['Oil, corn, peanut, and olive', 'Oil, olive, salad or cooking'])).toBe('Oil, olive, salad or cooking')
    expect(top('dried apricots', ['Apricots, raw', 'Apricots, dried, sulfured, uncooked'])).toBe('Apricots, dried, sulfured, uncooked')
  })

  it('asks again with fewer words when the whole phrase finds nothing', async () => {
    const asked: string[] = []
    const search = async (q: string) => { asked.push(q); return q === 'tomatoes' ? [food('Tomatoes, red, ripe, canned')] : [] }
    const [one] = await matchIngredients([{ text: '1 can diced tomatoes', food: 'canned diced tomatoes', grams: 400 }], search)
    expect(asked).toEqual(['canned diced tomatoes', 'diced tomatoes', 'tomatoes'])
    expect(one!.matches.map((m) => m.name)).toEqual(['Tomatoes, red, ripe, canned'])
  })

  it('sends the picture to the vision model and comes back matched', async () => {
    const { fetchImpl, calls } = lmStudio(JSON.stringify({
      name: 'Lentil soup', servings: 4, ingredients: [{ text: '1 cup red lentils', food: 'red lentils, dry', grams: 190 }], note: null,
    }))
    const reading = await readRecipe(JPEG, SETTINGS, async (q) => [food(q, 350)], fetchImpl)
    expect(reading).toMatchObject({ name: 'Lentil soup', servings: 4, model: 'eyes/model' })
    expect(reading.ingredients[0]).toMatchObject({ text: '1 cup red lentils', grams: 190, matches: [{ name: 'red lentils, dry' }] })
    const chat = calls.find((c) => c.url.endsWith('/api/v1/chat'))!.body!
    expect(chat.input).toEqual([{ type: 'text', content: 'Read this recipe.' }, { type: 'image', data_url: JPEG }])
  })

  it('says why when the picture was not a recipe', async () => {
    const { fetchImpl } = lmStudio(JSON.stringify({ name: null, servings: null, ingredients: [], note: 'a nutrition label' }))
    await expect(readRecipe(JPEG, SETTINGS, async () => [], fetchImpl)).rejects.toThrow(/Couldn't read a recipe there: a nutrition label/)
  })
})
