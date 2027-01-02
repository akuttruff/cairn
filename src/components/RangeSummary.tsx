import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ALCOHOL_KINDS, DEFAULT_CHARTS, GOAL_NUTRIENTS } from '../types.ts'
import { ENERGY_SHORT, LABELS, addDays, energyPlace, mondayOf, UNITS, dogWalksMet, goalDirection, goalMet, goalRangeFor, hasGoal, inPlace, localDate, whereIn, meditationMet, progress, waterMet } from '../lib/nutrition.ts'
import RangeNotes from './RangeNotes.tsx'
import { fmt, milesLabel } from '../lib/format.ts'
import { kindView } from '../lib/workoutIcons.ts'
import { SIT_MINUTES } from './MeditationTracker.tsx'
import { BodyRangeCard } from './BodyCard.tsx'
import { api } from '../lib/api.ts'
import { ENERGY_BANDS } from '../types.ts'
import type { ChartKey, DaySummary, EnergyPlace, EnergyRanges, MacroRange, NutrientKey, RangeView } from '../types.ts'

interface RangeSummaryProps {
  view: RangeView
  /** Tap a day's marker to jump straight to it in Day view. */
  onSelectDay: (date: string) => void
  /** Nutrition's cards (charts, goals met, water, alcohol) or Train's (workouts, meditation, dog walks, body). */
  part?: 'nutrition' | 'train'
  /** At the foot of Train's workouts card: this week's goals, to adjust. */
  workoutGoals?: ReactNode
  /** The calorie ranges for a week came in from the model: fetch the range again to draw them. */
  onRangesWritten?: () => void
}

/** One daily chart: a nutrient, or water, read off each day the same way. */
interface Series {
  /** Also the CSS class that colours it. */
  key: NutrientKey | 'water'
  label: string
  /** Which way the goal points: "reach", for a floor; empty when there's no goal (calories, carbs). */
  direction: string
  unit: string
  value: (d: DaySummary) => number
  /** That day's own target; null when there's none (carbs). */
  goal: (d: DaySummary) => MacroRange | null
  logged: (d: DaySummary) => boolean
  met: (value: number, goal: MacroRange) => boolean
  format: (value: number) => string
  /** Food: a holiday's value is drawn apart and not judged (water's too, the same way). */
  food: boolean
  /** The range's average, for the chart's header. */
  average: (view: RangeView) => number
  /** Calories only: the day's calorie ranges, drawn as bands behind the dots (null with none). */
  energy?: (d: DaySummary) => EnergyRanges | null
}

const nutrientSeries = (key: NutrientKey): Series => ({
  // Calories have no goal; they carry the model's calorie ranges instead, drawn as bands.
  ...(key === 'calories' ? { energy: (d: DaySummary) => d.energy } : {}),
  key,
  label: LABELS[key],
  direction: hasGoal(key) ? goalDirection() : '',
  unit: UNITS[key],
  value: (d) => d.totals[key],
  goal: (d) => goalRangeFor(d.goals, key),
  logged: (d) => d.entryCount > 0,
  met: (value, goal) => goalMet(value, goal),
  format: (value) => fmt(key, value),
  food: true,
  average: (view) => view.averages[key],
})

const WATER: Series = {
  key: 'water',
  label: 'Water',
  direction: 'reach',
  unit: 'oz',
  value: (d) => d.water,
  goal: (d) => ({ min: d.goals.water, max: d.goals.water }),
  logged: (d) => d.water > 0,
  met: (value, goal) => waterMet(value, goal.min),
  format: (value) => String(Math.round(value)),
  food: false,
  average: (view) => view.water.average,
}

/**
 * Everything that can be charted per day; Settings picks which (view.charts).
 * Meditation and workouts are shown as day boxes further down instead (a
 * sit or a session is done or not -- there is no curve to read).
 */
const SERIES: Record<ChartKey, Series> = {
  calories: nutrientSeries('calories'), protein: nutrientSeries('protein'), fat: nutrientSeries('fat'),
  carbs: nutrientSeries('carbs'), fiber: nutrientSeries('fiber'), water: WATER,
}

/** Where a day stands against its goal. Today isn't over, so it is only a hit or a miss once that can't change. */
type DayState = 'met' | 'missed' | 'pending' | 'logged' | 'unlogged' | 'future' | 'holiday'
const VERDICT: Record<DayState, string> = {
  met: 'goal met', missed: 'goal missed', pending: 'in progress', logged: 'logged', unlogged: 'nothing logged', future: 'still ahead',
  holiday: 'holiday, not counted',
}

function dayState(series: Series, d: DaySummary, today: string): DayState {
  if (d.date > today) return 'future'
  if (d.holiday) return 'holiday'
  if (!series.logged(d)) return 'unlogged'
  const goal = series.goal(d)
  if (!goal) return 'logged'
  const met = series.met(series.value(d), goal)
  if (d.date === today) {
    // A floor already reached is a hit; anything else is still open.
    return met ? 'met' : 'pending'
  }
  return met ? 'met' : 'missed'
}

/** A month chart's scale: round steps from zero, three or four of them, the last at or above `max`. */
function axisTicks(max: number): number[] {
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= rough)!
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

/**
 * Which days a month's charts name: each Monday, the 1st, and today. Today
 * wins over a neighbor it would run into, and a Monday over the 1st.
 */
function monthLabels(days: DaySummary[], today: string): Set<number> {
  // Days apart two names must be to fit side by side on a phone.
  const CLEAR = 4
  const now = days.findIndex((d) => d.date === today)
  const named = now >= 0 ? [now] : []
  const offer = (i: number): void => { if (named.every((j) => Math.abs(i - j) >= CLEAR)) named.push(i) }
  days.forEach((d, i) => { if (weekdayIndex(d.date) === 0) offer(i) })
  offer(0)
  return new Set(named)
}

/** "Mon 4" */
const weekdayDate = (date: string): string =>
  `${new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' })} ${Number(date.slice(8, 10))}`

/** "Oct 3" */
const shortDate = (date: string): string =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

interface RangeChartProps {
  series: Series
  view: RangeView
  today: string
  /** The day whose numbers the header is showing (Month view), if any. */
  selected: string | null
  /** A day was tapped. */
  onPick: (date: string) => void
  onRangesWritten?: () => void
}

/**
 * One series, a column per day.
 *
 * Both are BARS: separate daily totals, each against its own day's goal. A
 * week prints the value on each. A month has no room for that, so it has a
 * labeled scale and gridlines instead, and a tap on a day puts its numbers in
 * the header. Days with nothing logged, and days still ahead, are left empty.
 *
 * Both draw the goal the same way: a line at the day's target, and a
 * faint band on the side of it that counts as
 * good -- below a max, above a min, between the two lines of a calorie range -- so a bar or point inside the band is
 * a hit at a glance. Hits take the series colour; misses are rust, like an
 * over-the-max bar in Day view.
 *
 * A week of calories with the model's ranges is the exception: it zooms to the
 * ranges, so it is dots joined by a line. A month keeps its bars, from zero,
 * with the ranges shaded behind them up to the end of the current week.
 *
 * The band, goal line and connecting line are one SVG stretched over the
 * plot (viewBox 0-100, `preserveAspectRatio="none"`). Bars, dots and
 * labels are HTML in a grid of day columns on top, so they keep their real
 * pixel sizes; each column is the day's button. Both use the same slot
 * math -- day i spans i/n to (i+1)/n -- so they line up.
 */
function RangeChart({ series, view, today, selected, onPick, onRangesWritten }: RangeChartProps) {
  const { days } = view
  const n = days.length
  const isWeek = n <= 7
  // Every goal is a floor: the good side is above it.
  const goalOf = (d: DaySummary): number => series.goal(d)?.min ?? 0
  const states = days.map((d) => dayState(series, d, today))
  const drawn = (s: DayState): boolean => s === 'met' || s === 'missed' || s === 'pending' || s === 'logged'
  // A week of calories with the model's ranges: the scale zooms to the ranges and the days around them, so the bands
  // are tall enough to read. A zoomed scale can't carry bars (a bar's length is its amount from zero), so that
  // week is drawn as dots joined by a line, each with its value. A month stays on a scale from zero, with bars.
  const energies = days.map((d) => series.energy?.(d) ?? null)
  const ranged = energies.some((e) => e !== null)
  const dots = isWeek && ranged
  const ticks = isWeek ? [] : axisTicks(Math.max(
    // Room above the goal, so the good side of it always shows.
    ...days.map((d) => goalOf(d) * 1.1),
    ...days.map((d, i) => (drawn(states[i]!) ? series.value(d) : 0)),
    ...energies.map((e) => e?.maintenance.max ?? 0),
    1,
  ))
  let lo = 0
  let hi: number
  if (!isWeek) {
    hi = ticks[ticks.length - 1]!
  } else if (ranged) {
    const shown = [
      ...energies.flatMap((e) => (e ? [e.fastLoss.min, e.maintenance.max] : [])),
      ...days.filter((_, i) => drawn(states[i]!)).map((d) => series.value(d)),
    ]
    lo = Math.max(0, Math.floor((Math.min(...shown) - 150) / 100) * 100)
    // Room above the highest thing for a week's value labels.
    hi = Math.ceil((Math.max(...shown) + 250) / 100) * 100
  } else {
    // Headroom above the tallest thing, so a value label has somewhere to sit.
    hi = Math.max(...days.map(goalOf), ...days.map((d) => series.value(d)), 1) * 1.22
  }
  const slot = 100 / n
  const yPct = (value: number): number => Math.min(100, Math.max(0, ((value - lo) / (hi - lo)) * 100))
  // Consecutive days with the same ranges (a week, or weeks with the same plan) share one set of bands.
  const bandRuns: { from: number; to: number; e: EnergyRanges }[] = []
  // A month's stop at the end of the current week: later weeks' ranges have no days to read against them yet.
  const bandsEnd = addDays(mondayOf(today), 6)
  energies.forEach((e, i) => {
    if (!isWeek && days[i]!.date > bandsEnd) return
    const last = bandRuns[bandRuns.length - 1]
    if (e && last && last.to === i - 1 && ENERGY_BANDS.every((b) => last.e[b].min === e[b].min && last.e[b].max === e[b].max)) last.to = i
    else if (e) bandRuns.push({ from: i, to: i, e })
  })

  // The line: one run per stretch of consecutive logged days.
  const runs: string[] = []
  if (dots) {
    let run: string[] = []
    days.forEach((d, i) => {
      if (drawn(states[i]!)) run.push(`${(i + 0.5) * slot},${100 - yPct(series.value(d))}`)
      else if (run.length) { runs.push(run.join(' ')); run = [] }
    })
    if (run.length) runs.push(run.join(' '))
  }

  const picked = selected ? days.find((d) => d.date === selected) : undefined
  const pickedState = picked ? states[days.indexOf(picked)]! : null
  const average = series.average(view)
  const labeled = isWeek ? null : monthLabels(days, today)
  // The goal a month's header spells out: today's, or the month's last.
  const floor = isWeek ? 0 : goalOf(days.find((d) => d.date === today) ?? days[n - 1]!)

  return (
    <div className={`range-chart-wrap ${series.key}${isWeek ? '' : ' month'}`}>
      <div className="range-chart-head">
        <span className="range-chart-dot" aria-hidden="true" />
        <span className="range-chart-label">{series.label}</span>
        {series.direction && <span className="goal-dir">{series.direction}{floor > 0 && ` ${series.format(floor)} ${series.unit}`}</span>}
        <span className="range-chart-readout" aria-live="polite">
          {picked && pickedState
            ? <>{shortDate(picked.date)} · {drawn(pickedState) || pickedState === 'unlogged' || pickedState === 'holiday' ? `${series.format(series.value(picked))} ${series.unit} · ` : ''}{VERDICT[pickedState]}</>
            : average > 0 && <>avg {series.format(average)} {series.unit}</>}
        </span>
      </div>
      <div className={`range-chart-plot${isWeek && !ranged ? ' bars' : ''}${ranged ? ' ranged' : ''}`}>
        {ticks.map((t) => <span key={t} className="range-tick" style={{ bottom: `${yPct(t)}%` }} aria-hidden="true">{t.toLocaleString()}</span>)}
        <svg className="range-line-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {/* The calorie ranges, under everything, with a thin gap between them: where a day lands, not a goal it misses. */}
          {bandRuns.map(({ from, to, e }) => ENERGY_BANDS.map((band) => {
            const top = 100 - yPct(e[band].max)
            return (
              <rect
                key={`${band}-${from}`} className={`range-energy ${band}`} vectorEffect="non-scaling-stroke"
                x={from * slot} width={(to - from + 1) * slot} y={top} height={Math.max(0, 100 - yPct(e[band].min) - top)}
              />
            )
          }))}
          {ticks.map((t) => <line key={t} className={`range-grid${t === 0 ? ' base' : ''}`} x1={0} x2={100} y1={100 - yPct(t)} y2={100 - yPct(t)} />)}
          {days.map((d, i) => {
            const g = yPct(goalOf(d))
            if (g <= 0) return null
            return (
              <g key={d.date}>
                {/* The good side of the floor: above it. */}
                <rect className="range-band" x={i * slot} width={slot} y={0} height={100 - g} />
                <line className="range-goal-mark" x1={i * slot} x2={(i + 1) * slot} y1={100 - g} y2={100 - g} />
              </g>
            )
          })}
          {/* A month: a faint rule where each week starts. */}
          {!isWeek && days.map((d, i) => (i > 0 && weekdayIndex(d.date) === 0
            ? <line key={d.date} className="range-week-rule" x1={i * slot} x2={i * slot} y1={0} y2={100} />
            : null))}
          {runs.map((points, i) => <polyline key={i} className="range-line" points={points} vectorEffect="non-scaling-stroke" />)}
        </svg>
        <div className="range-cols" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {days.map((d, i) => {
            const state = states[i]!
            const value = series.value(d)
            const y = yPct(value)
            const e = energies[i]
            // With ranges, a logged day says where it landed among them, not whether it met a goal.
            const verdict = e && drawn(state) ? whereIn(value, e) : VERDICT[state]
            const label = state === 'future'
              ? `${d.date}: ${VERDICT.future}`
              : `${d.date}: ${series.format(value)} ${series.unit}, ${verdict}`
            return (
              <button
                key={d.date}
                type="button"
                className={`range-col ${state}${d.date === today ? ' today' : ''}${d.date === selected ? ' selected' : ''}`}
                onClick={() => onPick(d.date)}
                aria-label={label}
                title={label}
              >
                {state === 'holiday' && <span className="range-holiday" aria-hidden="true">H</span>}
                {drawn(state) && (!dots ? (
                  <>
                    <span className={`range-bar${e ? ` ${energyPlace(value, e)}` : ''}`} style={{ height: `${y}%` }} />
                    {/* Whole numbers on a week's bars; the exact value is in the label and Day view. */}
                    {isWeek && <span className="range-val" style={{ bottom: `calc(${y}% + 3px)` }}>{Math.round(value)}</span>}
                  </>
                ) : (
                  <>
                    <span className={`range-dot${e ? ` ${energyPlace(value, e)}` : ''}`} style={{ bottom: `${y}%` }} />
                    {/* A week's dots carry their values, as its bars do. */}
                    <span className="range-val" style={{ bottom: `calc(${y}% + 8px)` }}>{Math.round(value)}</span>
                  </>
                ))}
              </button>
            )
          })}
        </div>
      </div>
      {/* Which day is which, under every chart: every day of a week; Mondays, the 1st and today for a month. */}
      <div className="range-days" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }} aria-hidden="true">
        {days.map((d, i) => (
          <span key={d.date} className={d.date === today ? 'today' : ''}>
            {isWeek
              ? <>{WEEKDAYS[weekdayIndex(d.date)]} <span className="range-day-num">{Number(d.date.slice(8, 10))}</span></>
              : labeled?.has(i) && weekdayDate(d.date)}
          </span>
        ))}
      </div>
      {series.energy && <CalorieRanges view={view} onWritten={onRangesWritten} />}
    </div>
  )
}


/**
 * Under the calorie chart, with a BMR set: the model's three ranges for the
 * week (the current one, in a month), where the average day lands among
 * them, and the model's note. Weeks without ranges yet are asked for once
 * per visit, by themselves -- a model takes a minute or so -- and the range
 * is fetched again when they're in.
 */
function CalorieRanges({ view, onWritten }: { view: RangeView; onWritten?: () => void }) {
  const [writing, setWriting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = `${view.start}..${view.end}|${view.energy?.missing.join(',') ?? ''}`
  const attempted = useRef<string | null>(null)
  const missing = view.energy?.missing.length ?? 0

  const write = async (): Promise<void> => {
    setWriting(true)
    setError(null)
    try {
      await api.writeEnergy(view.start, view.end)
      onWritten?.()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setWriting(false)
    }
  }
  useEffect(() => {
    if (!missing || writing || attempted.current === key) return
    attempted.current = key
    void write()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, missing])

  if (!view.energy) return null
  const today = localDate()
  // The week to spell out: today's if it's in view, else the latest with ranges.
  const current = view.days.find((d) => d.date === today && d.energy)?.energy
  const isMonth = view.days.length > 7
  const shown = current ?? [...view.days].reverse().find((d) => d.energy)?.energy
  const n = (v: number): string => Math.round(v).toLocaleString()
  return (
    <div className="range-energy-note">
      {shown && isMonth && <RangeDays days={view.days} today={today} shown={shown} current={current !== undefined} />}
      {shown && !isMonth && (
        <div className="range-energy-key">
          {[...ENERGY_BANDS].reverse().map((b) => (
            <span key={b} className="range-energy-item">
              <span className={`key ${b}`} aria-hidden="true" />{ENERGY_SHORT[b]} <span className="nums">{n(shown[b].min)}–{n(shown[b].max)}</span>
            </span>
          ))}
        </div>
      )}
      {shown && view.energy.band && <div>Averaging {n(view.averages.calories)} kcal: {inPlace(view.energy.band)}.</div>}
      {shown && (shown.note || shown.tdee) && (
        <div className="range-energy-why">
          {shown.tdee ? <>Estimated burn: about {n(shown.tdee)} kcal a day. </> : null}{shown.note}{' '}
          <span className="range-energy-model">{shown.model}</span>
        </div>
      )}
      {writing && <div><span className="spinner" aria-hidden="true" /> Working out calorie ranges for {missing === 1 ? 'this plan' : `${missing} weeks' plans`}…</div>}
      {!writing && error && (
        <div>
          Couldn&apos;t work out the calorie ranges: {error}{' '}
          <button type="button" className="link-btn accent" onClick={() => void write()}>Try again</button>
        </div>
      )}
    </div>
  )
}

/**
 * A month's key and tally in one: each range's color and numbers, and how many
 * days landed in it, lowest first. Counts the days the average does -- finished,
 * logged, not a holiday; today only until a day has finished -- each against its
 * own week's ranges. Those move from week to week, so the numbers say whose they are.
 */
function RangeDays({ days, today, shown, current }: { days: DaySummary[]; today: string; shown: EnergyRanges; current: boolean }) {
  const finished = days.filter((d) => d.date < today)
  const basis = finished.length ? finished : days.filter((d) => d.date === today)
  const places = basis.flatMap((d) => (d.energy && d.entryCount > 0 && !d.holiday ? [energyPlace(d.totals.calories, d.energy)] : []))
  const n = (v: number): string => Math.round(v).toLocaleString()
  const band = (b: (typeof ENERGY_BANDS)[number]) => ({ place: b, name: ENERGY_SHORT[b], kcal: `${n(shown[b].min)}–${n(shown[b].max)}` })
  const rows: { place: EnergyPlace; name: string; kcal: string }[] = [
    { place: 'below', name: 'Below', kcal: `under ${n(shown.fastLoss.min)}` },
    band('fastLoss'), band('slowLoss'), band('maintenance'),
    { place: 'above', name: 'Above', kcal: `over ${n(shown.maintenance.max)}` },
  ]
  // Older ranges can have gaps; the row is only there when a day fell in one.
  if (places.includes('between')) rows.push({ place: 'between', name: 'Between ranges', kcal: '' })
  return (
    <table className="range-days-table" aria-label="Days in each calorie range">
      <thead>
        <tr><th scope="col">Range</th><th scope="col">{current ? 'This week' : 'Latest week'}, kcal</th><th scope="col">Days of {places.length}</th></tr>
      </thead>
      <tbody>
        {rows.map(({ place, name, kcal }) => {
          const count = places.filter((p) => p === place).length
          return (
            <tr key={place} className={count ? '' : 'none'}>
              <th scope="row"><span className={`key ${place}`} aria-hidden="true" />{name}</th><td>{kcal}</td><td>{count}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

type BoxState = 'full' | 'half' | 'empty'

/** Monday = 0 ... Sunday = 6, for lining a month up under weekday columns (weeks start on Monday). */
const weekdayIndex = (date: string): number => (new Date(`${date}T00:00:00`).getDay() + 6) % 7
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

interface DayBoxesProps {
  /** Also the CSS class that colours it. */
  kind: 'workout' | 'meditation' | 'dog'
  days: DaySummary[]
  today: string
  state: (d: DaySummary) => BoxState
  /** What the day had, for its label: "2 sits, 50 min". */
  describe: (d: DaySummary) => string
  onSelectDay: (date: string) => void
  /** A day off (a holiday, a rest day with nothing done): what it says, so the box is shaded as untracked, not missed or done. */
  off?: (d: DaySummary) => string | null
}

/**
 * One box per day, in Monday-first columns -- a week is one row, a month a little
 * calendar. A box is filled for a day that did it, half filled for a day partway
 * there (one sit of two), and empty otherwise; days still ahead are drawn faint,
 * so an unfilled future isn't read as a miss. Tap a box to open that day.
 */
function DayBoxes({ kind, days, today, state, describe, onSelectDay, off }: DayBoxesProps) {
  const first = days.length ? weekdayIndex(days[0]!.date) : 0
  const lead = first
  const heads = WEEKDAYS
  return (
    <div className={`day-boxes ${kind}`}>
      {heads.map((w, i) => <span key={i} className="day-boxes-weekday" aria-hidden="true">{w}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} aria-hidden="true" />)}
      {days.map((d) => {
        const future = d.date > today
        const s = future ? 'empty' : state(d)
        // Shaded ahead of time too, so a coming rest day shows as one.
        const why = off?.(d) ?? null
        const label = `${d.date}: ${why ?? (future ? 'still ahead' : describe(d))}`
        return (
          <button
            key={d.date}
            type="button"
            className={`day-box ${why ? 'empty off' : s}${future ? ' future' : ''}${d.date === today ? ' today' : ''}`}
            onClick={() => onSelectDay(d.date)}
            aria-label={label}
            title={label}
          >
            <span className="day-box-num">{Number(d.date.slice(8, 10))}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * A week or month at a glance: calories, protein, fiber and water per day
 * against each day's own goal (a bar a day), then a
 * scorecard of how many logged days met each goal, then water and alcohol.
 * Averages are explained in RangeView's own doc comment -- macros average
 * over days actually logged, water and alcohol over every day in the range.
 */
export default function RangeSummary({ view, onSelectDay, part = 'nutrition', workoutGoals, onRangesWritten }: RangeSummaryProps) {
  const { days, goals, scorecard, averages, loggedDays, totalDays, averagedDays, water, alcohol, workouts, meditation, dog } = view
  const today = localDate()
  const isWeek = days.length <= 7
  // Month view: the day whose numbers the chart headers show. Kept with the
  // range it was picked in, so stepping to another month starts with none.
  const [picked, setPicked] = useState<{ range: string; date: string } | null>(null)
  const selected = picked && picked.range === view.start ? picked.date : null
  // A week prints every value, so a tap goes straight to the day. A month's
  // first tap shows the day's numbers; a second tap on it opens the day.
  const pick = (date: string): void => {
    if (isWeek || selected === date) onSelectDay(date)
    else setPicked({ range: view.start, date })
  }
  const workoutState = (d: DaySummary): BoxState => (d.workouts > 0 ? 'full' : 'empty')
  // Both sits is a full box; one sit (anything short of the goal) is half.
  const meditationState = (d: DaySummary): BoxState =>
    meditationMet(d.meditationMinutes, d.goals.meditationMinutes) ? 'full' : d.meditationMinutes > 0 ? 'half' : 'empty'
  const workedOutDays = days.filter((d) => d.date <= today && workoutState(d) === 'full').length
  // A rest day isn't one to work out on, so it isn't counted against you -- unless you did anyway.
  const trainingDays = days.filter((d) => d.date <= today && (!d.rest || d.workouts > 0)).length
  const drankKinds = ALCOHOL_KINDS.filter((k) => alcohol.byKind[k] > 0)
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  const unloggedWater = totalDays - water.of
  // Every kind that was planned or done in the range, in the usual order.
  const workoutKinds = workouts.kinds.map((k) => k.id).filter((k) => workouts.goalByKind[k] > 0 || workouts.byKind[k] > 0)

  // Meditation and dog walks show on both sections: Train's week, and
  // Nutrition's week and month (Train has no month).
  const habits = (
    <>
      <section className="water-card" aria-label="Meditation">
        <div className="water-head">
          <span className="water-label">Meditation</span>
          <span className="water-num">
            {meditation.of ? `${meditation.met} of ${plural(meditation.of, 'day')}` : '—'}
            <span className="water-goal"> · {goals.meditationMinutes} min goal</span>
          </span>
        </div>
        <DayBoxes
          kind="meditation"
          off={(d) => (d.holiday ? 'holiday, not tracked' : null)}
          days={days}
          today={today}
          state={meditationState}
          describe={(d) => {
            const sits = Math.round(d.meditationMinutes / SIT_MINUTES)
            return d.meditationMinutes ? `${plural(sits, 'sit')}, ${d.meditationMinutes} min` : 'no meditation'
          }}
          onSelectDay={onSelectDay}
        />
        <div className="water-bottles">
          {meditation.total} min total · {meditation.average} min avg/day
          {meditation.streak > 1 && ` · ${meditation.streak}-day streak`}
        </div>
      </section>

      <section className="water-card" aria-label="Dog walks">
        <div className="water-head">
          <span className="water-label">Dog walks</span>
          <span className="water-num">
            {dog.of ? `${dog.met} of ${plural(dog.of, 'day')}` : '—'}
            <span className="water-goal"> · {plural(goals.dogWalks, 'walk')} a day</span>
          </span>
        </div>
        <DayBoxes
          kind="dog"
          off={(d) => (d.holiday ? 'holiday, not tracked' : null)}
          days={days}
          today={today}
          // Every walk is a full box; some but not all of them, half.
          state={(d) => (dogWalksMet(d.dogWalks, d.goals.dogWalks) ? 'full' : d.dogWalks > 0 ? 'half' : 'empty')}
          describe={(d) => (d.dogWalks ? `${plural(d.dogWalks, 'walk')}, ${milesLabel(d.dogMiles)}` : 'no walks')}
          onSelectDay={onSelectDay}
        />
        <div className="water-bottles">
          {plural(dog.walks, 'walk')} · {milesLabel(dog.miles)}
          {dog.streak > 1 && ` · ${dog.streak}-day streak`}
        </div>
      </section>
    </>
  )

  return (
    <section className="range-summary" aria-label="Range summary">
      {part === 'nutrition' && (
        <>
      {(view.charts ?? DEFAULT_CHARTS).map((key) => SERIES[key]).map((series) => (
        <RangeChart key={series.key} series={series} view={view} today={today} selected={selected} onPick={pick} onRangesWritten={onRangesWritten} />
      ))}
      {!isWeek && (view.charts ?? DEFAULT_CHARTS).length > 0 && <div className="range-hint">Tap a day for its numbers; tap it again to open that day.</div>}
      <div className="range-coverage">
        Logged {loggedDays} of {plural(totalDays, 'day')}
        {averagedDays < totalDays && <> · averages over {plural(averagedDays, 'finished day')}</>}
        {view.holidayDays > 0 && <> · {plural(view.holidayDays, 'holiday')} left out</>}
      </div>

      {/* Keyed by period: one period's notes, stale or missing, must never be taken for the next one's. */}
      <RangeNotes key={`${view.start}..${view.end}`} view={view} />

      <section className="scorecard" aria-label="Goals met">
        <div className="scorecard-head">
          <span className="water-label">Goals met</span>
          <span className="scorecard-note">
            {loggedDays ? 'of logged days' : 'nothing logged yet'}
          </span>
        </div>
        {GOAL_NUTRIENTS.map((key) => {
          const { met, of } = scorecard[key]
          return (
            <div key={key} className={`macro ${key} score-row`}>
              <div className="macro-head">
                <span className="macro-name">{LABELS[key]} <span className="goal-dir">{goalDirection()}</span></span>
                <span className="macro-num">
                  {of ? `${met} of ${plural(of, 'day')}` : '—'}
                  <span className="macro-goal"> · avg {fmt(key, averages[key])} {UNITS[key]}</span>
                </span>
              </div>
              <div
                className={`bar ${key}`}
                role="progressbar"
                aria-label={`${LABELS[key]} goal met`}
                aria-valuemin={0}
                aria-valuemax={of}
                aria-valuenow={met}
              >
                <div className="bar-fill" style={{ width: `${Math.round(progress(met, of) * 100)}%` }} />
              </div>
            </div>
          )
        })}
      </section>

      <section className="water-card" aria-label="Water">
        <div className="water-head">
          <span className="water-label">Water</span>
          <span className="water-num">
            {water.of ? `${water.met} of ${plural(water.of, 'day')}` : '—'}
            <span className="water-goal"> · {Math.round(goals.water)} oz goal</span>
          </span>
        </div>
        <div
          className="bar water"
          role="progressbar"
          aria-label="Water goal met"
          aria-valuemin={0}
          aria-valuemax={water.of}
          aria-valuenow={water.met}
        >
          <div className="bar-fill" style={{ width: `${Math.round(progress(water.met, water.of) * 100)}%` }} />
        </div>
        <div className="water-bottles">
          {Math.round(water.total)} oz total · {Math.round(water.average)} oz avg/day
          {unloggedWater > 0 && ` · ${plural(unloggedWater, 'day')} with none logged`}
        </div>
      </section>

        </>
      )}

      {part === 'train' && (
        <>
      <section className="water-card" aria-label="Workouts">
        <div className="water-head">
          <span className="water-label">Workouts</span>
          <span className="water-num">
            {workouts.sessions} of {workouts.goal}
            <span className="water-goal"> planned</span>
          </span>
        </div>
        <DayBoxes
          kind="workout"
          days={days}
          today={today}
          state={workoutState}
          off={(d) => (d.rest && !d.workouts ? 'rest day' : null)}
          describe={(d) => (d.workouts ? `${plural(d.workouts, 'workout')}` : 'no workout')}
          onSelectDay={onSelectDay}
        />
        <div className="water-bottles">Worked out {workedOutDays} of {plural(trainingDays, 'training day')} so far</div>
        {/* Each activity against its goal for the range (from each week's own plan). */}
        <ul className="plan-list range-plan" aria-label="Workouts by activity">
          {workoutKinds.map((k) => {
            const done = workouts.byKind[k]
            const goal = workouts.goalByKind[k]
            return (
              <li key={k} className={`plan-row${goal > 0 && done >= goal ? ' met' : ''}`}>
                <span className="plan-name">{kindView(workouts.kinds, k).label}</span>
                <span className="plan-pips" aria-hidden="true">
                  {Array.from({ length: Math.max(goal, done) }, (_, i) => (
                    <span key={i} className={`pip${i < done ? ' done' : ''}${i >= goal ? ' extra' : ''}`} />
                  ))}
                </span>
                <span className="plan-count">{done} of {goal}</span>
              </li>
            )
          })}
        </ul>
        {workouts.minutes > 0 && <div className="water-bottles">{workouts.minutes} min logged</div>}
        {workoutGoals}
      </section>

      {habits}

      <BodyRangeCard body={view.body} />
        </>
      )}

      {part === 'nutrition' && alcohol.total > 0 && (
        <section className="water-card" aria-label="Alcohol">
          <div className="water-head">
            <span className="water-label">Alcohol</span>
            <span className="water-num">
              {alcohol.total} drink{alcohol.total === 1 ? '' : 's'}
              <span className="water-goal"> · {alcohol.average} avg/day · {Math.round(alcohol.calories)} kcal</span>
            </span>
          </div>
          <div className="water-bottles">{drankKinds.map((k) => `${alcohol.byKind[k]} ${k}`).join(', ')}</div>
        </section>
      )}

      {part === 'nutrition' && habits}
    </section>
  )
}
