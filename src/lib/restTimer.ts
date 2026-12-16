/**
 * The rest between sets. Ticking a set starts it; the bar above the section
 * tabs (components/RestTimer.tsx) counts it down and chimes at the end.
 *
 * It is kept as the moment the rest ends, not a count of seconds left, so a
 * phone that slept or a switch to another app doesn't stall it: the time
 * left is worked out afresh from the clock. It is saved, so a reload keeps it.
 *
 * Each movement remembers the length last settled on with the +/- buttons
 * (heavy squats want longer than curls), so the next set starts from that.
 */

export interface Rest {
  /** What the length is remembered under: the lift, or the item's name. */
  key: string
  /** Shown on the bar: the movement just done. */
  label: string
  /** The whole rest, in seconds, as adjusted. */
  total: number
  /** When it ends (ms since the epoch). */
  endsAt: number
  /** The set that started it, so unticking that set takes it back. */
  owner: string
}

export const DEFAULT_REST_S = 90
export const REST_STEP_S = 15
const MIN_REST_S = 15
const MAX_REST_S = 600

const REST_KEY = 'cairn.rest'
const LENGTHS_KEY = 'cairn.restLengths'

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch { return null }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch { /* private mode: just not kept across reloads */ }
}

let current: Rest | null = read<Rest>(REST_KEY)
const listeners = new Set<() => void>()

function set(next: Rest | null): void {
  current = next
  write(REST_KEY, next)
  for (const l of listeners) l()
}

export function subscribeRest(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getRest(): Rest | null {
  return current
}

/** The length this movement rests for: what was last settled on, or the default. */
export function restLength(key: string): number {
  return read<Record<string, number>>(LENGTHS_KEY)?.[key] ?? DEFAULT_REST_S
}

/** Start (or restart) the rest after a set of `label`. */
export function startRest(key: string, label: string, owner: string, now = Date.now()): void {
  const total = restLength(key)
  set({ key, label, owner, total, endsAt: now + total * 1000 })
}

/**
 * Lengthen or shorten the running rest by `delta` seconds, and remember the
 * new length for this movement. Never shorter than a moment from now.
 */
export function adjustRest(delta: number, now = Date.now()): void {
  if (!current) return
  const total = Math.min(MAX_REST_S, Math.max(MIN_REST_S, current.total + delta))
  const endsAt = Math.max(now + 1000, current.endsAt + (total - current.total) * 1000)
  const lengths = read<Record<string, number>>(LENGTHS_KEY) ?? {}
  write(LENGTHS_KEY, { ...lengths, [current.key]: total })
  set({ ...current, total, endsAt })
}

/** Skip the rest, or clear it once it's over. */
export function stopRest(): void {
  if (current) set(null)
}

/** The set that started the rest was unticked: there's no rest to take. */
export function cancelRestFor(owner: string): void {
  if (current?.owner === owner) set(null)
}
