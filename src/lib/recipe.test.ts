import { describe, it, expect } from 'vitest'
import { recipeFood, recipeTotal, rowOf } from './recipe.ts'
import type { Food, RecipeIngredient } from '../types.ts'

const usda = (name: string, calories: number, protein: number, fiber: number | null): Food => ({
  id: `usda:${name}`, name, source: 'usda', per100g: { calories, protein, fat: 1, carbs: 10, fiber },
})
const ing = (text: string, grams: number | null, matches: Food[]): RecipeIngredient => ({ text, query: text, grams, matches })

const rows = [
  rowOf(ing('1 cup oats', 80, [usda('Oats', 380, 13, 10)])), // 304 kcal
  rowOf(ing('2 cups milk', 480, [usda('Milk, whole', 60, 3.2, null), usda('Milk, skim', 34, 3.4, null)])), // 288 kcal
  rowOf(ing('salt to taste', null, [usda('Salt', 0, 0, 0)])), // no weight: not counted
  rowOf(ing('a mystery', 20, [])), // no match: not counted
]

describe('a recipe from its ingredients', () => {
  it('adds up the lines that have a match and a weight', () => {
    const t = recipeTotal(rows)
    expect(t).toMatchObject({ grams: 560, counted: 2 })
    expect(t.nutrients.calories).toBeCloseTo(592, 0)
    expect(t.nutrients.fiber).toBe(8) // only the oats say; milk's unknown fiber isn't counted as zero
  })

  it('follows a different match, a changed weight, and a line left out', () => {
    const changed = rows.map((r, i) => (i === 1 ? { ...r, pick: 1, gramsText: '240' } : i === 0 ? { ...r, pick: -1 } : r))
    expect(recipeTotal(changed)).toMatchObject({ grams: 240, counted: 1 })
    expect(recipeTotal(changed).nutrients.calories).toBeCloseTo(81.6, 1)
  })

  it('becomes a food with per-100 g numbers and one serving of the total split up', () => {
    const f = recipeFood('Overnight oats', 2, rows)!
    expect(f.per100g!.calories).toBeCloseTo(105.7, 1) // 592 kcal over 560 g
    expect(f.servings).toEqual([{ label: '1 serving', grams: 280 }])
    expect(f.perServing).toMatchObject({ label: '1 serving', grams: 280 })
    expect(f.perServing!.nutrients.calories).toBeCloseTo(296, 0)
    expect(f.note).toBe('From a recipe, 2 servings: 1 cup oats (80 g Oats); 2 cups milk (480 g Milk, whole)')
  })

  it('is no food with nothing counted', () => {
    expect(recipeFood('Nothing', 2, [rows[2]!, rows[3]!])).toBeNull()
  })
})
