import { describe, it, expect } from 'vitest'
import { energyFingerprint, energyInput, parseBurn, rangesFrom } from './energy.ts'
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

describe('rangesFrom', () => {
  it('makes three ranges that meet end to end from the burn', () => {
    expect(rangesFrom(2300, 1500)).toEqual({
      maintenance: { min: 2150, max: 2450 }, slowLoss: { min: 1800, max: 2150 }, fastLoss: { min: 1550, max: 1800 },
    })
    // The burn is rounded to 50 first, so the edges are round numbers.
    expect(rangesFrom(2276, 1500).maintenance).toEqual({ min: 2150, max: 2450 })
  })

  it('keeps fast fat loss at or above the BMR, and at least 100 wide when the burn is close to it', () => {
    expect(rangesFrom(2600, 1900).fastLoss).toEqual({ min: 1900, max: 2100 })
    expect(rangesFrom(2000, 1450).fastLoss).toEqual({ min: 1400, max: 1500 })
  })
})

describe('parseBurn', () => {
  it('reads the burn and the note, even with prose around the JSON', () => {
    expect(parseBurn('Here you go:\n{"tdee": 2300, "note": "**Mostly** lifting."}', 1500)).toEqual({ tdee: 2300, note: 'Mostly lifting.' })
    expect(parseBurn('{"tdee": "2,280"}', 1500)).toEqual({ tdee: 2280, note: '' })
  })

  it("refuses a burn that doesn't make sense for the BMR", () => {
    expect(parseBurn('no idea', 1500)).toBeNull()
    expect(parseBurn('{"tdee": 1500}', 1500)).toBeNull() // no more than the BMR itself
    expect(parseBurn('{"tdee": 4500}', 1500)).toBeNull() // three times it
    expect(parseBurn('{"maintenance": [2200, 2400]}', 1500)).toBeNull()
  })
})
