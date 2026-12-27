import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Camera, Search, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api.ts'
import { chime } from '../../lib/chime.ts'
import { shrinkImage } from '../../lib/image.ts'
import { pictureOf } from '../../lib/pictures.ts'
import { fmt, parseNum } from '../../lib/format.ts'
import { recipeFood, recipeTotal, rowNutrients, rowOf } from '../../lib/recipe.ts'
import type { RecipeRow } from '../../lib/recipe.ts'
import type { Food, NewEntry, Nutrients } from '../../types.ts'
import { useElapsed } from '../../hooks/useElapsed.ts'

const macros = (n: Nutrients): string =>
  `${fmt('calories', n.calories)} kcal · P ${fmt('protein', n.protein)} · F ${fmt('fat', n.fat)} · C ${fmt('carbs', n.carbs)} · Fib ${fmt('fiber', n.fiber)}`

/**
 * A recipe from a photo: a vision model lists the ingredients with a weight
 * for each, and each is matched in USDA. Every line shows its match and
 * grams to be put right -- the weights are estimates and a match can be the
 * wrong food -- then the recipe is saved to My foods, a serving at a time.
 */
export function RecipeTab({ onLog, onSaved }: {
  onLog: (e: Omit<NewEntry, 'date' | 'meal'>) => Promise<void>
  onSaved?: (food: Food) => void
}) {
  const [started, setStarted] = useState<number | null>(null)
  const reading = started != null
  const seconds = useElapsed(started)
  const [read, setRead] = useState<{ model: string; note?: string } | null>(null)
  const [name, setName] = useState('')
  const [servings, setServings] = useState('')
  const [rows, setRows] = useState<RecipeRow[]>([])
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const scan = async (file: File): Promise<void> => {
    setStarted(Date.now())
    try {
      const { reading: r } = await api.readRecipe(await shrinkImage(file))
      setName(r.name ?? '')
      setServings(r.servings ? String(r.servings) : '')
      setRows(r.ingredients.map(rowOf))
      setRead({ model: r.model, note: r.note })
      chime('done')
    } catch (err) {
      chime('failed')
      toast.error((err as Error).message)
    } finally {
      setStarted(null)
    }
  }
  const scanPicture = useEffectEvent((file: File) => { void scan(file) })

  // A pasted screenshot of a recipe reads too.
  useEffect(() => {
    if (reading) return
    const paste = (e: ClipboardEvent): void => {
      const file = pictureOf(e.clipboardData)
      if (!file) return
      e.preventDefault()
      scanPicture(file)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [reading])

  const update = (i: number, change: Partial<RecipeRow>): void => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...change } : r)))

  /** Search USDA again for one line, with words the person typed. */
  const research = async (i: number, q: string): Promise<void> => {
    if (q.trim().length < 2) return
    try {
      const found = await api.search(q.trim())
      const matches = found.usda.filter((f) => f.per100g).slice(0, 5)
      update(i, { query: q.trim(), matches, pick: matches.length ? 0 : -1 })
      if (!matches.length) toast.error(`Nothing in USDA for “${q.trim()}”`)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const total = recipeTotal(rows)
  const n = parseNum(servings)
  const count = n != null && n >= 1 && n <= 100 ? Math.round(n) : null
  const food = count && name.trim() ? recipeFood(name, count, rows) : null

  const save = async (): Promise<Food | null> => {
    if (!food) return null
    try {
      return await api.saveFood(food)
    } catch (err) {
      toast.error(`Couldn't save to My foods: ${(err as Error).message}`)
      return null
    }
  }
  const saveOnly = async (): Promise<void> => {
    setBusy(true)
    const saved = await save()
    setBusy(false)
    if (saved) { toast.success(`Saved ${saved.name} to My foods`); onSaved?.(saved) }
  }
  const saveAndLog = async (): Promise<void> => {
    if (!food) return
    setBusy(true)
    const saved = await save()
    const serving = food.perServing!
    await onLog({
      name: food.name, grams: serving.grams, perUnit: serving.nutrients,
      amount: { quantity: 1, unit: serving.label, unitGrams: serving.grams }, foodId: saved?.id, source: 'custom',
    })
    setBusy(false)
  }

  return (
    <>
      <div className="drawer-scroll" data-vaul-no-drag>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          aria-label="Recipe picture"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void scan(file)
          }}
        />
        {reading
          ? (
            <div className="lookup-status" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>Reading the recipe and matching its ingredients… {seconds}s</span>
            </div>
          )
          : (
            <button type="button" className="lookup-btn" onClick={() => fileRef.current?.click()}>
              <Camera size={16} aria-hidden="true" />
              {read ? 'Read another recipe' : 'Photograph a recipe'}
            </button>
          )}
        {!reading && !read && <div className="hint">A cookbook page, a recipe card or a screenshot. Or paste one here.</div>}
        {read && !reading && (
          <>
            <div className="hint warn" role="status">
              <TriangleAlert size={13} aria-hidden="true" />
              <span>
                Read by {read.model}. The weights are its estimates and a match can be the wrong food: check each line.
                {read.note ? ` ${read.note}` : ''}
              </span>
            </div>
            <div className="amount-row">
              <div className="field">
                <label htmlFor="recipe-name">Name</label>
                <input id="recipe-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lentil soup" />
              </div>
              <div className="field">
                <label htmlFor="recipe-servings">Servings</label>
                <input id="recipe-servings" type="text" inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)} placeholder="e.g. 4" />
              </div>
            </div>
            <ul className="recipe-rows" aria-label="Ingredients">
              {rows.map((r, i) => {
                const part = rowNutrients(r)
                return (
                  <li key={`${i}-${r.text}`} className={`recipe-row${part ? '' : ' left-out'}`}>
                    <div className="recipe-line">{r.text}</div>
                    <div className="recipe-match">
                      <select
                        aria-label={`Match for ${r.text}`}
                        value={r.pick}
                        onChange={(e) => update(i, { pick: Number(e.target.value) })}
                      >
                        {r.matches.map((m, k) => <option key={m.id} value={k}>{m.name}</option>)}
                        <option value={-1}>{r.matches.length ? 'Leave out' : 'No match found'}</option>
                      </select>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="recipe-grams"
                        aria-label={`Grams of ${r.text}`}
                        value={r.gramsText}
                        onChange={(e) => update(i, { gramsText: e.target.value })}
                        placeholder="g"
                      />
                      <span className="recipe-g">g</span>
                    </div>
                    <form
                      className="recipe-search"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void research(i, String(new FormData(e.currentTarget).get('q') ?? ''))
                      }}
                    >
                      <input name="q" type="text" defaultValue={r.query} aria-label={`Search for ${r.text}`} />
                      <button type="submit" className="icon-btn" aria-label={`Search again for ${r.text}`}>
                        <Search size={14} aria-hidden="true" />
                      </button>
                      <span className="recipe-kcal">{part ? `${fmt('calories', part.calories)} kcal` : 'not counted'}</span>
                    </form>
                  </li>
                )
              })}
            </ul>
            <div className="recipe-total" aria-label="Recipe total">
              <div>Whole recipe ({total.grams} g, {total.counted} of {rows.length} ingredients): {macros(total.nutrients)}</div>
              {food?.perServing && <div className="recipe-serving">Each of {count} servings ({food.perServing.grams} g): {macros(food.perServing.nutrients)}</div>}
            </div>
            {!name.trim() && <div className="hint">Give it a name to save it.</div>}
            {name.trim() && !count && <div className="hint">Say how many servings it makes (1 to 100).</div>}
          </>
        )}
      </div>
      {read && !reading && (
        <div className="drawer-actions">
          <div className="row">
            <button type="button" disabled={!food || busy} onClick={() => void saveOnly()}>Save to My foods</button>
            <button type="button" className="primary" disabled={!food || busy} onClick={() => void saveAndLog()}>Save and log 1 serving</button>
          </div>
        </div>
      )}
    </>
  )
}
