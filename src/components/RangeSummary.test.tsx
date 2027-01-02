import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { addDays, localDate, mondayOf } from '../lib/nutrition'
import type { RangeView, ResolvedGoals } from '../types'
import { api } from '../lib/api'
import RangeSummary from './RangeSummary'

const TODAY = new Date().toISOString().slice(0, 10)
const RANGE = (n: number): { min: number; max: number } => ({ min: n, max: n })
const GOALS: ResolvedGoals = {
  protein: RANGE(150), fat: RANGE(65), fiber: 30,
  water: 96, alcoholWeekly: 7, meditationMinutes: 10, dogWalks: 2, walkMiles: 1,
}

const NO_KINDS = { wod: 0, weightlifting: 0, run: 0, cycling: 0, yoga: 0, pilates: 0 }
const PLAN = { wod: 2, weightlifting: 2, run: 0, cycling: 0, yoga: 4, pilates: 1 }
const WORKOUT_KINDS_DEF = [
  { id: 'wod', label: 'WOD', icon: 'flame' as const },
  { id: 'weightlifting', label: 'Lifting', icon: 'dumbbell' as const },
  { id: 'run', label: 'Run', icon: 'footprints' as const },
  { id: 'cycling', label: 'Cycling', icon: 'bike' as const },
  { id: 'yoga', label: 'Yoga', icon: 'sparkles' as const },
  { id: 'pilates', label: 'Pilates', icon: 'person-standing' as const },
]

const ZERO = { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 }

const BODY_METRICS_NULL = {
  weight: null, bodyFat: null, leanMass: null, bmi: null,
} as const

/** Build a RangeView for the given number of days starting from `start`. */
function makeRangeView(
  start: string,
  daysCount: number,
  overrides: Partial<RangeView> = {}
): RangeView {
  const end = addDays(start, daysCount - 1)
  return {
    start,
    end,
    goals: GOALS,
    scorecard: { protein: { met: 0, of: 0 }, fat: { met: 0, of: 0 }, fiber: { met: 0, of: 0 } },
    charts: ['calories', 'protein', 'fiber', 'water'],
    totalDays: daysCount,
    loggedDays: 0,
    averagedDays: daysCount,
    holidayDays: 0,
    totals: ZERO,
    averages: ZERO,
    water: { total: 0, average: 0, met: 0, of: 0 },
    alcohol: { total: 0, average: 0, calories: 0, byKind: { beer: 0, wine: 0, liquor: 0 } },
    workouts: { sessions: 0, days: 0, minutes: 0, kinds: WORKOUT_KINDS_DEF, byKind: NO_KINDS, goalByKind: PLAN, goal: 9 },
    meditation: { total: 0, average: 0, days: 0, met: 0, of: 0, streak: 0 },
    dog: { walks: 0, miles: 0, days: 0, met: 0, of: 0, streak: 0 },
    body: BODY_METRICS_NULL as any,
    energy: null,
    days: Array.from({ length: daysCount }, (_, i) => ({
      date: addDays(start, i),
      entryCount: 0,
      holiday: false, rest: false,
      water: 0,
      alcohol: 0,
      workouts: 0,
      workoutMinutes: 0,
      meditationMinutes: 0,
      dogWalks: 0,
      dogMiles: 0,
      energy: null,
      goals: { protein: RANGE(150), fat: RANGE(65), fiber: 30, water: 96, alcoholWeekly: 7, meditationMinutes: 10, dogWalks: 2, walkMiles: 1 },
      totals: ZERO,
      missing: ZERO,
    })),
    ...overrides,
  }
}

const onSelectDay = (_date: string) => {} // No-op for tests

describe('RangeSummary holidays', () => {
  it("marks a holiday on the food charts instead of judging it, and says it's left out", () => {
    const monday = mondayOf(addDays(TODAY, -7)) // last week: every day finished
    const base = makeRangeView(monday, 7)
    const days = base.days.map((d, i) => (i === 3
      ? { ...d, holiday: true, entryCount: 4, water: 50, totals: { ...ZERO, calories: 3200 } }
      : d))
    render(<RangeSummary view={{ ...base, days, holidayDays: 1 }} onSelectDay={onSelectDay} />)
    const feast = addDays(monday, 3)
    expect(screen.getAllByRole('button', { name: `${feast}: 3200 kcal, holiday, not counted` })).toHaveLength(1)
    // Water isn't judged that day either: a holiday is untracked.
    expect(screen.getByRole('button', { name: `${feast}: 50 oz, holiday, not counted` })).toBeInTheDocument()
    expect(screen.getByText(/1 holiday left out/)).toBeInTheDocument()
  })
})

describe('RangeSummary Monday-first alignment', () => {
  it('renders workout DayBoxes with M T W T F S S headers', () => {
    const monday = mondayOf(TODAY)
    const view = makeRangeView(monday, 7)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Query for all weekday header spans
    const weekdaySpans = document.querySelectorAll('.day-boxes-weekday')
    expect(weekdaySpans.length).toBeGreaterThan(7) // At least one DayBoxes with 7 headers

    // Get the first 7 weekday headers (from workout DayBoxes)
    const workoutHeaders = Array.from(weekdaySpans).slice(0, 7).map(el => el.textContent)
    expect(workoutHeaders).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })

  it('renders meditation DayBoxes with M T W T F S S headers', () => {
    const monday = mondayOf(TODAY)
    const view = makeRangeView(monday, 7)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Find the meditation section and get its weekday headers
    const meditationSection = screen.getByLabelText('Meditation')
    const meditationHeaders = meditationSection.querySelectorAll('.day-boxes-weekday')
    expect(meditationHeaders.length).toBe(7)

    const meditationHeaderText = Array.from(meditationHeaders).map(el => el.textContent)
    expect(meditationHeaderText).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })

  it('shows meditation and dog walks on the Nutrition week and month too', () => {
    const monday = mondayOf(TODAY)
    for (const length of [7, 30]) {
      const { unmount } = render(<RangeSummary view={makeRangeView(monday, length)} onSelectDay={onSelectDay} />)
      expect(screen.getByLabelText('Meditation')).toBeInTheDocument()
      expect(screen.getByLabelText('Dog walks')).toBeInTheDocument()
      expect(screen.queryByLabelText('Workouts')).not.toBeInTheDocument()
      unmount()
    }
  })

  it('renders dog walk DayBoxes with M T W T F S S headers', () => {
    const monday = mondayOf(TODAY)
    const view = makeRangeView(monday, 7)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Find the dog walks section and get its weekday headers
    const dogSection = screen.getByLabelText('Dog walks')
    const dogHeaders = dogSection.querySelectorAll('.day-boxes-weekday')
    expect(dogHeaders.length).toBe(7)

    const dogHeaderText = Array.from(dogHeaders).map(el => el.textContent)
    expect(dogHeaderText).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })

  it('renders range-days with Monday-first weekday letters and dates for week view', () => {
    const monday = mondayOf(TODAY)
    const view = makeRangeView(monday, 7)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Verify the component renders with week view structure
    expect(document.querySelector('.range-summary')).toBeTruthy()

    // Verify DayBoxes headers are Monday-first (this is the key assertion for Monday-first alignment)
    // The DayBoxes always render with weekday headers, regardless of part
    const weekdaySpans = document.querySelectorAll('.day-boxes-weekday')
    expect(weekdaySpans.length).toBeGreaterThan(7)

    const firstDayBoxHeaders = Array.from(weekdaySpans).slice(0, 7).map(el => el.textContent)
    expect(firstDayBoxHeaders).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })

  /** What a month's charts name along the bottom, from the first chart. */
  const monthNames = (): string[] =>
    [...document.querySelector('.range-days')!.children].map((el) => el.textContent ?? '').filter(Boolean)

  it('names the 1st and each Monday under a finished month', () => {
    render(<RangeSummary view={makeRangeView('2026-10-01', 31)} onSelectDay={onSelectDay} />) // a Thursday
    expect(monthNames()).toEqual(['Thu 1', 'Mon 5', 'Mon 12', 'Mon 19', 'Mon 26'])
  })

  it('leaves the 1st unnamed when a Monday is too close to it', () => {
    render(<RangeSummary view={makeRangeView('2026-08-01', 31)} onSelectDay={onSelectDay} />) // a Saturday
    expect(monthNames()).toEqual(['Mon 3', 'Mon 10', 'Mon 17', 'Mon 24', 'Mon 31'])
  })

  it('names today in the current month, over a Monday it would run into', () => {
    const today = localDate()
    render(<RangeSummary view={makeRangeView(addDays(mondayOf(today), -7), 31)} onSelectDay={onSelectDay} />)
    const marked = document.querySelector('.range-days .today')!
    expect(marked.textContent).toMatch(new RegExp(` ${Number(today.slice(8, 10))}$`))
    const at = [...document.querySelector('.range-days')!.children].flatMap((el, i) => (el.textContent ? [i] : []))
    at.slice(1).forEach((i, k) => expect(i - at[k]!).toBeGreaterThanOrEqual(4))
  })

  it('rules off each week of a month where its Monday starts', () => {
    render(<RangeSummary view={makeRangeView('2026-10-01', 31)} onSelectDay={onSelectDay} />)
    // 4 charts, each with the month's four Mondays.
    expect(document.querySelectorAll('.range-week-rule')).toHaveLength(16)
  })

  it('renders DayBoxes with correct lead blanks for month starting on Wednesday', () => {
    // November 4, 2026 is a Wednesday (getDay() = 3 when created as local date)
    // weekdayIndex for Wednesday: (3 + 6) % 7 = 2, so there should be 2 lead blanks
    // Use the same date format as RangeSummary (local date with T00:00:00)
    const wednesday = '2026-11-04'
    const wedDate = new Date(`${wednesday}T00:00:00`)
    const weekdayIndex = (wedDate.getDay() + 6) % 7
    
    const view = makeRangeView(wednesday, 31)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Find the workout DayBoxes section
    const workoutSection = screen.getByLabelText('Workouts')
    const dayBoxesContainer = workoutSection.querySelector('.day-boxes.workout')
    expect(dayBoxesContainer).toBeInTheDocument()

    // The DayBoxes structure is:
    // - 7 weekday header spans (.day-boxes-weekday)
    // - N lead blank spans (where N = weekdayIndex of first day)
    // - 31 day box buttons
    
    // Count lead blanks: they are spans that come after the 7 headers but before any button
    const allChildren = Array.from(dayBoxesContainer!.children)
    
    // First 7 are weekday headers, last 31 are day buttons
    // The middle ones (if any) are lead blanks
    const potentialLeadBlanks = allChildren.slice(7, 7 + 31)
    const leadBlankCount = potentialLeadBlanks.filter(child => 
      child.tagName === 'SPAN' && !child.classList.contains('day-boxes-weekday')
    ).length
    
    // For Wednesday, weekdayIndex = 2, so there should be 2 lead blanks
    expect(leadBlankCount).toBe(weekdayIndex)
  })

  it('shades a rest day with no workout as a day off, ahead of time too, and a holiday likewise for meditation and dog walks', () => {
    const view = makeRangeView(mondayOf(TODAY), 7)
    view.days[1]!.rest = true
    view.days[6]!.rest = true
    view.days[3]!.rest = true
    view.days[3]!.workouts = 1 // worked out on a rest day anyway: a done day, not shaded
    view.days[2]!.holiday = true
    view.days[2]!.dogWalks = 2 // logged on the holiday by accident: still shaded
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)
    const offIn = (name: string) => Array.from(screen.getByLabelText(name).querySelectorAll('.day-box.off')).map((b) => b.getAttribute('aria-label'))
    expect(offIn('Workouts')).toEqual([`${view.days[1]!.date}: rest day`, `${view.days[6]!.date}: rest day`])
    expect(offIn('Meditation')).toEqual([`${view.days[2]!.date}: holiday, not tracked`])
    expect(offIn('Dog walks')).toEqual([`${view.days[2]!.date}: holiday, not tracked`])
  })

  it('DayBoxes headers are Monday-first (M T W T F S S), not Sunday-first', () => {
    // This test verifies that DayBoxes render with Monday-first headers.
    // If WEEKDAYS reverted to ['S','M','T','W','T','F','S'], this would fail.
    
    const monday = mondayOf(TODAY)
    const view = makeRangeView(monday, 7)
    render(<RangeSummary view={view} part="train" onSelectDay={onSelectDay} />)

    // Find the workout DayBoxes section
    const workoutSection = screen.getByLabelText('Workouts')
    const dayBoxesContainer = workoutSection.querySelector('.day-boxes.workout')
    expect(dayBoxesContainer).toBeInTheDocument()

    const weekdayHeaders = dayBoxesContainer!.querySelectorAll('.day-boxes-weekday')
    expect(weekdayHeaders.length).toBe(7)

    const headerText = Array.from(weekdayHeaders).map(el => el.textContent)
    
    // Monday-first order, not Sunday-first ['S','M','T','W','T','F','S']
    expect(headerText).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S'])
  })
})

describe('RangeSummary notes', () => {
  it("leaves a finished month's notes alone when stepping back to it from one whose notes are stale", async () => {
    const today = localDate()
    const current = { ...makeRangeView(today, 28), loggedDays: 1 }
    const before = { ...makeRangeView(addDays(today, -28), 28), loggedDays: 20 }
    vi.spyOn(api, 'notes').mockImplementation(async (start, end) => ({
      notes: { start, end, text: start === today ? 'This month.' : 'Last month.', model: 'm', at: 1, stale: start === today },
    }))
    const write = vi.spyOn(api, 'writeNotes').mockRejectedValue(new Error('not asked for'))
    try {
      const { rerender } = render(<RangeSummary view={current} onSelectDay={onSelectDay} />)
      expect(await screen.findByText('This month.')).toBeInTheDocument()
      rerender(<RangeSummary view={before} onSelectDay={onSelectDay} />)
      expect(await screen.findByText('Last month.')).toBeInTheDocument()
      expect(write).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
    }
  })
})

describe('RangeSummary calorie ranges', () => {
  const energy = {
    maintenance: { min: 2200, max: 2400 }, slowLoss: { min: 1800, max: 2000 }, fastLoss: { min: 1500, max: 1700 },
    note: 'Five sessions, mostly lifting.', model: 'coach-27b', at: 1,
  }

  it('draws the three ranges on the calorie chart, with where the average lands and the note', () => {
    const base = makeRangeView(mondayOf(addDays(TODAY, -7)), 7)
    const view: RangeView = {
      ...base,
      averages: { ...ZERO, calories: 1900 },
      days: base.days.map((d) => ({ ...d, energy })),
      energy: { missing: [], band: 'slowLoss' },
    }
    const { container } = render(<RangeSummary view={view} onSelectDay={onSelectDay} />)
    // One band per range for the week: its days share them.
    expect(container.querySelectorAll('.calories rect.range-energy.slowLoss')).toHaveLength(1)
    // A day says where it landed, not whether it met a goal.
    expect(screen.getAllByRole('button', { name: /in the (maintenance|slow fat-loss|fast fat-loss) range|between ranges|above maintenance|below fast fat loss|nothing logged/ }).length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.protein .range-energy')).toHaveLength(0)
    // The key runs lowest first, like the scale: fast fat loss, slow, maintenance.
    const items = [...document.querySelectorAll('.range-energy-item')].map((el) => el.textContent)
    expect(items).toEqual(['Fast loss 1,500–1,700', 'Slow loss 1,800–2,000', 'Maintain 2,200–2,400'])
    expect(screen.getByText('Averaging 1,900 kcal: in the slow fat-loss range.')).toBeInTheDocument()
    expect(screen.getByText(/Five sessions, mostly lifting/)).toBeInTheDocument()
  })

  it('draws a month as bars on a labeled scale from zero, in the color of the range each lands in', () => {
    const base = makeRangeView('2026-10-01', 31)
    const days = base.days.map((d, i) => ({ ...d, energy, ...(i === 0 ? { entryCount: 2, totals: { ...ZERO, calories: 1900 } } : {}) }))
    const { container } = render(<RangeSummary view={{ ...base, days, energy: { missing: [], band: null } }} onSelectDay={onSelectDay} />)
    const ticks = [...container.querySelectorAll('.calories .range-tick')].map((el) => el.textContent)
    expect(ticks).toEqual(['0', '1,000', '2,000', '3,000'])
    const bar = container.querySelector<HTMLElement>('.calories .range-bar')!
    expect(bar).toHaveClass('slowLoss')
    expect(parseFloat(bar.style.height)).toBeCloseTo((1900 / 3000) * 100)
    expect(container.querySelectorAll('.range-dot, .range-line')).toHaveLength(0)
  })

  /** The month table's rows, as [range, days]. */
  const tally = (): string[][] =>
    [...screen.getByRole('table', { name: 'Days in each calorie range' }).querySelectorAll('tbody tr')]
      .map((tr) => [tr.children[0]!.textContent!, tr.children[2]!.textContent!])

  it("counts a month's days in each range, against each day's own week, leaving out holidays and unlogged days", () => {
    const base = makeRangeView('2026-10-01', 31)
    const higher = { ...energy, maintenance: { min: 2600, max: 2800 }, slowLoss: { min: 2150, max: 2500 }, fastLoss: { min: 1800, max: 2100 } }
    const kcal = [1400, 1600, 1900, 1950, 2300, 2500, 1750]
    const days = base.days.map((d, i) => {
      if (i < kcal.length) return { ...d, energy, entryCount: 1, totals: { ...ZERO, calories: kcal[i]! } }
      if (i === 10) return { ...d, energy: higher, entryCount: 1, totals: { ...ZERO, calories: 1900 } } // fast loss that week
      if (i === 11) return { ...d, energy, entryCount: 1, holiday: true, totals: { ...ZERO, calories: 1900 } }
      return { ...d, energy }
    })
    render(<RangeSummary view={{ ...base, days, energy: { missing: [], band: null } }} onSelectDay={onSelectDay} />)
    expect(tally()).toEqual([['Below', '1'], ['Fast loss', '2'], ['Slow loss', '2'], ['Maintain', '1'], ['Above', '1'], ['Between ranges', '1']])
    expect(screen.getByRole('columnheader', { name: 'Days of 8' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Latest week, kcal' })).toBeInTheDocument()
  })

  it('leaves an unfinished today out of the count, unless no day has finished', () => {
    const today = localDate()
    const view = (start: string): RangeView => {
      const base = makeRangeView(start, 28)
      const days = base.days.map((d) => ({ ...d, energy, ...(d.date <= today ? { entryCount: 1, totals: { ...ZERO, calories: d.date === today ? 400 : 1900 } } : {}) }))
      return { ...base, days, energy: { missing: [], band: null } }
    }
    const { unmount } = render(<RangeSummary view={view(addDays(today, -2))} onSelectDay={onSelectDay} />)
    expect(tally()).toEqual([['Below', '0'], ['Fast loss', '0'], ['Slow loss', '2'], ['Maintain', '0'], ['Above', '0']])
    unmount()
    render(<RangeSummary view={view(today)} onSelectDay={onSelectDay} />)
    expect(tally()[0]).toEqual(['Below', '1'])
  })

  it("stops a month's ranges at the end of the current week", () => {
    const monday = mondayOf(localDate())
    const base = makeRangeView(monday, 28)
    const { container } = render(
      <RangeSummary view={{ ...base, days: base.days.map((d) => ({ ...d, energy })), energy: { missing: [], band: null } }} onSelectDay={onSelectDay} />,
    )
    const band = container.querySelector('.calories rect.range-energy.slowLoss')!
    expect(Number(band.getAttribute('x'))).toBe(0)
    expect(Number(band.getAttribute('width'))).toBeCloseTo((7 / 28) * 100)
  })

  it('shows nothing of it without a BMR', () => {
    const { container } = render(<RangeSummary view={makeRangeView(mondayOf(TODAY), 7)} onSelectDay={onSelectDay} />)
    expect(container.querySelector('.range-energy')).toBeNull()
    expect(screen.queryByText(/Maintenance/)).toBeNull()
  })
})
