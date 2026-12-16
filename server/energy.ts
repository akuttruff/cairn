import { createHash } from 'node:crypto'
import { chatText, chooseModel, extractJson } from './research.ts'
import { plainNote } from '../src/lib/nutrition.ts'
import type { EnergyBand, EnergyRanges, Settings, WorkoutKindDef, WorkoutPlan } from '../src/types.ts'

/**
 * Daily calorie ranges for a week of training. The local model makes the one
 * call that needs judgment: from the BMR and the week's plan (each day's
 * sessions, from the training schema when it covers the week, else the
 * sessions per activity), the average daily burn (TDEE). The ranges follow
 * from that by fixed deficits (rangesFrom), so they always meet end to end
 * and never drift on their own. The burn is asked for twice and averaged, as
 * one answer can run a couple of hundred kcal high or low.
 *
 * What they're written from is fingerprinted (energyFingerprint), so a week
 * with the same plan and BMR as one already done reuses its ranges, and a
 * changed plan or BMR gets new ones.
 */

/** A coach-sized model thinks first; a few minutes at most. */
export const ENERGY_TIMEOUT_MS = 5 * 60_000
/** Room for the thinking as well as the short answer. */
export const ENERGY_MAX_TOKENS = 8000
/** Part of the fingerprint: changing the prompt in a way that should redo every week means bumping this. */
const PROMPT_VERSION = 4

export const ENERGY_PROMPT = [
  'You are a sports nutrition coach. From someone\'s basal metabolic rate (BMR) and one week of their training plan,',
  'estimate their total daily energy expenditure (TDEE): the kcal they burn per day, averaged over the whole week, rest days included.',
  'Judge each session by what it actually is: an easy yoga flow burns far less than heavy lifting or a hard conditioning workout,',
  'and a deload week less than a full one. Sessions marked optional may not happen: count them for half.',
  'Be realistic rather than generous: someone training four to six times a week usually burns 1.4 to 1.7 times their BMR.',
  'Reply with JSON only, no other text: {"tdee":kcal per day as a whole number,"note":"at most two short sentences,',
  'under 45 words in all, addressed as you, on what drives this estimate or what to watch for"}.',
].join(' ')

/**
 * The three ranges from a daily burn, meeting end to end: maintenance within
 * 150 of it; slow fat loss 150 to 500 under it (roughly 0.3 to 1 lb a week);
 * fast fat loss 500 to 750 under it (1 to 1.5 lb a week), but never below the
 * BMR -- unless the burn is so close to the BMR that the range would vanish,
 * when it keeps 100 kcal.
 */
export function rangesFrom(tdee: number, bmr: number): Pick<EnergyRanges, EnergyBand> {
  const t = Math.round(tdee / 50) * 50
  return {
    maintenance: { min: t - 150, max: t + 150 },
    slowLoss: { min: t - 500, max: t - 150 },
    fastLoss: { min: Math.min(Math.max(Math.round(bmr), t - 750), t - 600), max: t - 500 },
  }
}

/** A week's plan as the energy ranges are written from it: the schema's days, or failing that, sessions per activity. */
export interface EnergyWeek {
  bmr: number
  /** Latest weight in kg, if the scale has sent one. */
  weightKg: number | null
  schema: {
    name: string; goals: string; deload: boolean
    days: { date: string; sessions: { title: string; kind: string; optional: boolean; items: { name: string; text: string }[] }[] }[]
  } | null
  plan: WorkoutPlan
  kinds: WorkoutKindDef[]
}

const label = (kinds: WorkoutKindDef[], id: string): string => kinds.find((k) => k.id === id)?.label ?? id
const weekday = (date: string): string =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })

/** The week laid out for the model. */
export function energyInput(w: EnergyWeek): string {
  const lines = [`BMR: ${Math.round(w.bmr)} kcal a day.`]
  if (w.weightKg) lines.push(`Body weight: ${Math.round(w.weightKg * 2.20462)} lb.`)
  if (w.schema) {
    lines.push(`Training plan: ${w.schema.name}.${w.schema.goals ? ` Its goals: ${w.schema.goals}` : ''}`)
    if (w.schema.deload) lines.push('This is a deload week: lighter than usual.')
    lines.push('The week, day by day:')
    for (const d of w.schema.days) {
      if (!d.sessions.length) {
        lines.push(`${weekday(d.date)}: rest`)
        continue
      }
      const sessions = d.sessions.map((s) => {
        const items = s.items.map((it) => (it.text && it.text !== 'tick' ? `${it.name} ${it.text}` : it.name)).join('; ')
        return `${s.title} (${label(w.kinds, s.kind)}${s.optional ? ', optional' : ''})${items ? `: ${items}` : ''}`
      })
      lines.push(`${weekday(d.date)}: ${sessions.join(' | ')}`)
    }
  } else {
    const planned = Object.entries(w.plan).filter(([, n]) => n > 0).map(([id, n]) => `${label(w.kinds, id)} ×${n}`)
    lines.push(planned.length ? `Sessions this week: ${planned.join(', ')} (no details beyond the activity).` : 'No training planned this week.')
  }
  return lines.join('\n')
}

/**
 * What a week's ranges depend on: the BMR, the weight, and the shape of the
 * plan -- each day's sessions and their items by name, but not the weights
 * on the bar, which move with every new PR and barely move the calories.
 */
export function energyFingerprint(w: EnergyWeek): string {
  const basis = {
    v: PROMPT_VERSION,
    bmr: Math.round(w.bmr),
    weight: w.weightKg ? Math.round(w.weightKg) : null,
    week: w.schema
      ? { name: w.schema.name, deload: w.schema.deload, days: w.schema.days.map((d) => d.sessions.map((s) => [s.title, s.kind, s.optional, s.items.map((it) => it.name)])) }
      : Object.entries(w.plan).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)),
  }
  return createHash('sha1').update(JSON.stringify(basis)).digest('hex').slice(0, 16)
}

/** The longest note kept; a longer one is cut back to its last whole sentence within this. */
const NOTE_MAX = 320

/** `text` cut back to whole sentences within `max` characters, never mid-word: what a long note keeps. */
export function wholeSentences(text: string, max: number): string {
  if (text.length <= max) return text
  const head = text.slice(0, max)
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), /[.!?]$/.test(head) ? head.length - 1 : -1)
  if (end > 0) return head.slice(0, end + 1)
  return `${head.slice(0, head.lastIndexOf(' '))}…`
}

/** The model's answer, checked: a burn that makes sense for the BMR (1.1 to 2.5 times it), and the note. Null if not. */
export function parseBurn(text: string, bmr: number): { tdee: number; note: string } | null {
  const json = extractJson(text) as Record<string, unknown> | null
  if (!json || typeof json !== 'object') return null
  const raw = json.tdee
  const tdee = typeof raw === 'number' ? raw : Number.parseFloat(String(raw ?? '').replace(/,/g, ''))
  if (!Number.isFinite(tdee) || tdee < bmr * 1.1 || tdee > bmr * 2.5) return null
  const note = typeof json.note === 'string' ? wholeSentences(plainNote(json.note.replace(/\*\*(.+?)\*\*/g, '$1').trim()), NOTE_MAX) : ''
  return { tdee: Math.round(tdee), note }
}

/** How many times the burn is asked for; the answers are averaged. */
export const ENERGY_ASKS = 2

/** Ask the coach's model (else the research one) for a week's burn, and make the ranges from it. */
export async function writeRanges(w: EnergyWeek, settings: Settings, fetchImpl: typeof fetch, abort?: AbortSignal): Promise<EnergyRanges> {
  const signal = AbortSignal.any([AbortSignal.timeout(ENERGY_TIMEOUT_MS), ...(abort ? [abort] : [])])
  const { model, reasoning } = await chooseModel(settings, fetchImpl, signal, settings.planChatModel)
  const body: Record<string, unknown> = { model, system_prompt: ENERGY_PROMPT, input: energyInput(w), max_output_tokens: ENERGY_MAX_TOKENS }
  if (reasoning) body.reasoning = reasoning
  const asks = await Promise.allSettled(Array.from({ length: ENERGY_ASKS }, () => chatText(settings, body, fetchImpl, signal)))
  const answers = asks.flatMap((a) => (a.status === 'fulfilled' ? [parseBurn(a.value, w.bmr)] : [])).filter((a) => a !== null)
  if (!answers.length) {
    const failed = asks.find((a) => a.status === 'rejected')
    if (failed) throw (failed as PromiseRejectedResult).reason
    throw new Error('The model\'s estimate of your daily burn didn\'t make sense. Try again.')
  }
  const tdee = Math.round(answers.reduce((sum, a) => sum + a.tdee, 0) / answers.length)
  return { ...rangesFrom(tdee, w.bmr), tdee, note: answers[0]!.note, model, at: Date.now() }
}
