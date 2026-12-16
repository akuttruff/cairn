import { createHash } from 'node:crypto'
import { chatText, chooseModel, extractJson } from './research.ts'
import { plainNote } from '../src/lib/nutrition.ts'
import type { EnergyRanges, MacroRange, Settings, WorkoutKindDef, WorkoutPlan } from '../src/types.ts'

/**
 * Daily calorie ranges for a week of training, from the local model: given
 * the BMR and the week's plan (each day's sessions, from the training schema
 * when it covers the week, else the sessions per activity), how much to eat
 * to maintain, to lose fat slowly and to lose it fast. The coach's model
 * writes them, as it would answer the question in the chat.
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
const PROMPT_VERSION = 3

export const ENERGY_PROMPT = [
  'You are a sports nutrition coach. From someone\'s basal metabolic rate (BMR) and one week of their training plan,',
  'estimate their total daily energy expenditure, averaged over the week, and give three daily calorie ranges for that week:',
  'maintenance (eat this to hold weight), slowLoss (sustainable fat loss, about 0.5 to 1 lb a week, kind to training and recovery)',
  'and fastLoss (aggressive fat loss, about 1 to 1.5 lb a week; still never under what is safe for someone training like this).',
  'Judge each session by what it actually is: an easy yoga flow burns far less than heavy lifting or a hard conditioning workout,',
  'and a deload week less than a full one. Sessions marked optional may not happen: count them for half.',
  'Ranges are whole kcal per day, each 100 to 300 wide, fastLoss below slowLoss below maintenance.',
  'Together they must cover one unbroken span, meeting end to end with no gap and no overlap:',
  'fastLoss\'s max is exactly slowLoss\'s min, and slowLoss\'s max is exactly maintenance\'s min.',
  'Reply with JSON only, no other text: {"maintenance":[min,max],"slowLoss":[min,max],"fastLoss":[min,max],"note":"at most two',
  'short sentences, under 45 words in all, addressed as you, on what drives these numbers or what to watch for"}.',
  'In the note, name the ranges as maintenance, slow fat loss and fast fat loss, never by their JSON keys.',
].join(' ')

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

/** A [min, max] pair the model gave, as a range: whole numbers, in order, within reason. */
function toRange(raw: unknown): MacroRange | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const [a, b] = raw.map((v) => (typeof v === 'number' ? v : Number.parseFloat(String(v).replace(/,/g, ''))))
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  const min = Math.round(Math.min(a!, b!))
  const max = Math.round(Math.max(a!, b!))
  return min >= 800 && max <= 6000 ? { min, max } : null
}

/** The model's answer, checked: three sane ranges, lowest to highest. Null if it doesn't hold together. */
export function parseRanges(text: string): Omit<EnergyRanges, 'model' | 'at'> | null {
  const json = extractJson(text) as Record<string, unknown> | null
  if (!json || typeof json !== 'object') return null
  const maintenance = toRange(json.maintenance)
  const slowLoss = toRange(json.slowLoss)
  const fastLoss = toRange(json.fastLoss)
  if (!maintenance || !slowLoss || !fastLoss) return null
  // Each range lower than the one above it.
  if (!(fastLoss.min <= slowLoss.min && slowLoss.min <= maintenance.min && fastLoss.max <= slowLoss.max && slowLoss.max <= maintenance.max)) return null
  // The three meet end to end, so every figure lands in exactly one. A model that leaves a gap or an
  // overlap anyway has it closed at the middle of the two edges.
  const low = Math.round((fastLoss.max + slowLoss.min) / 2)
  const high = Math.round((slowLoss.max + maintenance.min) / 2)
  if (!(fastLoss.min < low && low < high && high < maintenance.max)) return null
  fastLoss.max = low
  slowLoss.min = low
  slowLoss.max = high
  maintenance.min = high
  const note = typeof json.note === 'string' ? wholeSentences(plainNote(json.note.replace(/\*\*(.+?)\*\*/g, '$1').trim()), NOTE_MAX) : ''
  return { maintenance, slowLoss, fastLoss, note }
}

/** Ask the coach's model (else the research one) for a week's ranges. */
export async function writeRanges(w: EnergyWeek, settings: Settings, fetchImpl: typeof fetch, abort?: AbortSignal): Promise<EnergyRanges> {
  const signal = AbortSignal.any([AbortSignal.timeout(ENERGY_TIMEOUT_MS), ...(abort ? [abort] : [])])
  const { model, reasoning } = await chooseModel(settings, fetchImpl, signal, settings.planChatModel)
  const body: Record<string, unknown> = { model, system_prompt: ENERGY_PROMPT, input: energyInput(w), max_output_tokens: ENERGY_MAX_TOKENS }
  if (reasoning) body.reasoning = reasoning
  const ranges = parseRanges(await chatText(settings, body, fetchImpl, signal))
  if (!ranges) throw new Error('The model\'s calorie ranges didn\'t hold together. Try again.')
  return { ...ranges, model, at: Date.now() }
}
