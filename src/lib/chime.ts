/**
 * Short sounds, made with Web Audio so there is no sound file to ship or
 * cache. Two are quiet notices: two rising notes when an answer is ready, two
 * falling ones when it failed. Two are for the rest timer and are meant to be
 * heard over a podcast in the gym: a pip for each of the last three seconds,
 * and a loud bright "next set" call at the end.
 *
 * iPhone Safari only lets a page make sound that a tap started, and the
 * chime comes long after the tap that asked for it. So every tap resumes the
 * shared audio context (and the first one plays a moment of silence on it),
 * which keeps it allowed to play later. iOS can suspend it again when the app
 * is backgrounded; the next tap brings it back.
 *
 * Left to itself, Safari mixes a page's sound in under whatever else is
 * playing, so a podcast at full volume drowns it. For the rest-timer sounds
 * the page's audio session is made "transient" while they play, which asks
 * iOS to turn the other audio down meanwhile, as a navigation prompt does,
 * and afterwards is let go, so the podcast comes back up. Browsers without
 * the Audio Session API just play them loud.
 *
 * Web Audio follows the phone's silent switch, so a muted phone stays quiet.
 */

export type ChimeTone = 'done' | 'failed' | 'tick' | 'go'

interface Note { freq: number; at: number; len: number; gain: number; wave: OscillatorType }

const G5 = 783.99
const C6 = 1046.5

/** The rest timer's "next set": G G C, twice, bright and loud. */
const CALL: Note[] = [0, 0.95].flatMap((round) => [
  { freq: G5, at: round, len: 0.16, gain: 0.6, wave: 'triangle' as const },
  { freq: G5, at: round + 0.2, len: 0.16, gain: 0.6, wave: 'triangle' as const },
  { freq: C6, at: round + 0.4, len: 0.5, gain: 0.65, wave: 'triangle' as const },
])

const SOUNDS: Record<ChimeTone, Note[]> = {
  done: [659.25, 987.77].map((freq, i) => ({ freq, at: i * 0.13, len: 0.5, gain: 0.3, wave: 'sine' as const })), // E5 then B5
  failed: [523.25, 392].map((freq, i) => ({ freq, at: i * 0.13, len: 0.5, gain: 0.3, wave: 'sine' as const })), // C5 then G4
  tick: [{ freq: C6, at: 0, len: 0.12, gain: 0.55, wave: 'triangle' }],
  go: CALL,
}

/** Whether a tone is one of the rest timer's, to be heard over other audio. */
const loud = (tone: ChimeTone): boolean => tone === 'tick' || tone === 'go'

/** How long a tone lasts, in seconds. */
const lengthOf = (tone: ChimeTone): number => Math.max(...SOUNDS[tone].map((n) => n.at + n.len))

/**
 * After the last loud sound, how long the other audio stays turned down. Long
 * enough that the pips a second apart and the call after them share one dip,
 * rather than the podcast bobbing up and down between them.
 */
const RELEASE_AFTER_S = 1.5

let ctx: AudioContext | null = null

function context(): AudioContext | null {
  if (ctx) return ctx
  const AC = window.AudioContext
    ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try { ctx = new AC() } catch { return null }
  return ctx
}

let unlocked = false

/** Call once at startup: taps from then on keep the chime allowed to play. */
export function listenForChimeUnlock(): void {
  const wake = (): void => {
    const c = context()
    if (!c) return
    if (c.state !== 'running') void c.resume().catch(() => { /* not this tap */ })
    if (!unlocked) {
      unlocked = true
      try {
        const src = c.createBufferSource()
        src.buffer = c.createBuffer(1, 1, 22050)
        src.connect(c.destination)
        src.start(0)
      } catch { /* the resume alone is enough on most browsers */ }
    }
  }
  for (const type of ['pointerdown', 'keydown', 'touchend'] as const) {
    window.addEventListener(type, wake, { capture: true, passive: true })
  }
}

/** Safari's Audio Session API (Safari 16.4 on): how this page's sound shares the phone with other apps'. */
interface AudioSession { type: string }
const audioSession = (): AudioSession | null =>
  (navigator as Navigator & { audioSession?: AudioSession }).audioSession ?? null

let releaseTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Turn other audio down until `seconds` from now. The session's kind is only
 * read when the page's audio starts up, so the context is paused while it
 * changes and started again after (allowed without a tap, once a tap has).
 */
async function duck(c: AudioContext, seconds: number): Promise<void> {
  const session = audioSession()
  if (!session) return
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = setTimeout(() => { void release(c) }, seconds * 1000)
  if (session.type === 'transient') return
  if (c.state === 'running') await c.suspend()
  session.type = 'transient'
}

/** Let the other audio come back up: stop this page's sound and return the session to the default. */
async function release(c: AudioContext): Promise<void> {
  releaseTimer = null
  const session = audioSession()
  if (!session) return
  try { await c.suspend() } catch { /* already stopped */ }
  session.type = 'auto'
}

function play(c: AudioContext, tone: ChimeTone): void {
  const t0 = c.currentTime + 0.02
  for (const note of SOUNDS[tone]) {
    const start = t0 + note.at
    const end = start + note.len
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = note.wave
    osc.frequency.value = note.freq
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(note.gain, start + 0.01)
    gain.gain.setValueAtTime(note.gain, start + Math.min(0.06, note.len / 3))
    gain.gain.exponentialRampToValueAtTime(0.0001, end)
    osc.connect(gain).connect(c.destination)
    osc.start(start)
    osc.stop(end + 0.05)
  }
}

/** Play a sound, if this browser allows sound right now; otherwise stay quiet. */
export function chime(tone: ChimeTone = 'done'): void {
  const c = context()
  if (!c) return
  const go = async (): Promise<void> => {
    if (loud(tone)) await duck(c, lengthOf(tone) + RELEASE_AFTER_S)
    if (c.state !== 'running') await c.resume()
    if (c.state === 'running') play(c, tone)
  }
  // Sound is a nicety, never an error.
  void go().catch(() => { /* not allowed yet */ })
}
