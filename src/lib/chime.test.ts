import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A stand-in AudioContext that records what was played and what state it went through. */
class FakeContext {
  static last: FakeContext
  state: 'running' | 'suspended' = 'suspended'
  currentTime = 0
  destination = {}
  notes: number[] = []
  log: string[] = []
  constructor() { FakeContext.last = this }
  resume = vi.fn(async () => { this.state = 'running'; this.log.push(`resume as ${session.type}`) })
  suspend = vi.fn(async () => { this.state = 'suspended'; this.log.push('suspend') })
  createOscillator() {
    const osc = { type: 'sine', frequency: { value: 0 }, connect: (g: unknown) => g, start: () => { this.notes.push(osc.frequency.value) }, stop: () => {} }
    return osc
  }
  createGain() {
    const g = { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (d: unknown) => d }
    return g
  }
}

const session = { type: 'auto' }

async function load() {
  vi.resetModules()
  return import('./chime.ts')
}

beforeEach(() => {
  vi.useFakeTimers()
  session.type = 'auto'
  vi.stubGlobal('AudioContext', FakeContext)
  Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  delete (navigator as { audioSession?: unknown }).audioSession
})

describe('chime', () => {
  it('turns other audio down for the rest-timer sounds, and lets it back up after', async () => {
    const { chime } = await load()
    chime('go')
    await vi.advanceTimersByTimeAsync(0)
    const c = FakeContext.last
    expect(session.type).toBe('transient')
    expect(c.log).toEqual(['resume as transient'])
    expect(c.notes.length).toBe(6)
    // Still down a moment after the call ends, then back to the default, with the page's sound stopped.
    await vi.advanceTimersByTimeAsync(2500)
    expect(session.type).toBe('transient')
    await vi.advanceTimersByTimeAsync(1000)
    expect(session.type).toBe('auto')
    expect(c.log.at(-1)).toBe('suspend')
  })

  it('keeps one dip across the pips and the call, rather than bobbing between them', async () => {
    const { chime } = await load()
    for (const tone of ['tick', 'tick', 'tick'] as const) {
      chime(tone)
      await vi.advanceTimersByTimeAsync(1000)
      expect(session.type).toBe('transient')
    }
    chime('go')
    await vi.advanceTimersByTimeAsync(0)
    const c = FakeContext.last
    // Switched to transient once, at the first pip; never let go in between.
    expect(c.log).toEqual(['resume as transient'])
  })

  it('leaves the session alone for the quiet notices', async () => {
    const { chime } = await load()
    chime('done')
    await vi.advanceTimersByTimeAsync(5000)
    expect(session.type).toBe('auto')
    expect(FakeContext.last.log).toEqual(['resume as auto'])
    expect(FakeContext.last.notes).toEqual([659.25, 987.77])
  })

  it('still plays where there is no Audio Session API', async () => {
    delete (navigator as { audioSession?: unknown }).audioSession
    const { chime } = await load()
    chime('go')
    await vi.advanceTimersByTimeAsync(0)
    expect(FakeContext.last.notes.length).toBe(6)
  })
})
