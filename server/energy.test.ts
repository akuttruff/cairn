import { describe, it, expect } from 'vitest'
import { energyFingerprint, energyInput, parseRanges } from './energy.ts'
import type { EnergyWeek } from './energy.ts'
import { DEFAULT_WORKOUT_KINDS } from '../src/types.ts'

const SCHEMA_WEEK: EnergyWeek = {
  bmr: 1500,
  weightKg: null,
  plan: { weightlifting: 2, cycling: 1 },
  kinds: DEFAULT_WORKOUT_KINDS,
  schema: {
    name: 'Rebuild after covid', goals: 'Get back to pre-illness strength.', deload: false,
    days: [
      { date: '2026-12-14', sessions: [{ title: 'Lower', kind: 'weightlifting', optional: false, items: [{ name: 'Back squat', text: '5×5 @ 95' }] }] },
      { date: '2026-12-15', sessions: [{ title: 'Zone 2 ride', kind: 'cycling', optional: false, items: [{ name: 'Ride', text: '45 min' }] }] },
      { date: '2026-12-16', sessions: [] },
      { date: '2026-12-17', sessions: [{ title: 'Flow', kind: 'yoga', optional: true, items: [] }] },
    ],
  },
}

describe('energyInput', () => {
  it('lays the week out day by day, from the training schema', () => {
    const input = energyInput({ ...SCHEMA_WEEK, weightKg: 70 })
    expect(input).toMatch(/^BMR: 1500 kcal a day\./)
    expect(input).toMatch(/Body weight: 154 lb\./)
    expect(input).toMatch(/Training plan: Rebuild after covid\. Its goals: Get back/)
    expect(input).toMatch(/Mon: Lower \(Lifting\): Back squat 5×5 @ 95/)
    expect(input).toMatch(/Tue: Zone 2 ride \(Cycling\): Ride 45 min/)
    expect(input).toMatch(/Wed: rest/)
    expect(input).toMatch(/Thu: Flow \(Yoga, optional\)/)
  })

  it('falls back to sessions per activity for a week the schema does not cover', () => {
    expect(energyInput({ ...SCHEMA_WEEK, schema: null })).toMatch(/Sessions this week: Lifting ×2, Cycling ×1/)
  })
})

describe('energyFingerprint', () => {
  it('ignores the weights on the bar, but not the sessions or the BMR', () => {
    const fp = energyFingerprint(SCHEMA_WEEK)
    const heavier = structuredClone(SCHEMA_WEEK)
    heavier.schema!.days[0]!.sessions[0]!.items[0]!.text = '5×5 @ 105'
    expect(energyFingerprint(heavier)).toBe(fp)
    const moved = structuredClone(SCHEMA_WEEK)
    moved.schema!.days[2]!.sessions = moved.schema!.days[1]!.sessions
    expect(energyFingerprint(moved)).not.toBe(fp)
    expect(energyFingerprint({ ...SCHEMA_WEEK, bmr: 1600 })).not.toBe(fp)
  })
})

describe('parseRanges', () => {
  const GOOD = { maintenance: [2200, 2400], slowLoss: [1800, 2000], fastLoss: [1500, 1700], note: '**Mostly** lifting.' }

  it('reads the three ranges and the note, even with prose around the JSON', () => {
    expect(parseRanges(`Here you go:\n${JSON.stringify(GOOD)}`)).toEqual({
      maintenance: { min: 2200, max: 2400 }, slowLoss: { min: 1800, max: 2000 }, fastLoss: { min: 1500, max: 1700 }, note: 'Mostly lifting.',
    })
    // A pair given high-to-low, or as text with a comma, still reads.
    expect(parseRanges(JSON.stringify({ ...GOOD, maintenance: ['2,400', 2200] }))?.maintenance).toEqual({ min: 2200, max: 2400 })
  })

  it("refuses ranges that don't hold together", () => {
    expect(parseRanges('no idea')).toBeNull()
    expect(parseRanges(JSON.stringify({ ...GOOD, fastLoss: undefined }))).toBeNull()
    expect(parseRanges(JSON.stringify({ ...GOOD, slowLoss: [2300, 2500] }))).toBeNull()
    expect(parseRanges(JSON.stringify({ ...GOOD, fastLoss: [300, 500] }))).toBeNull()
  })
})
