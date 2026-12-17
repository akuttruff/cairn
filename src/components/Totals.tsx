import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ENERGY_LABEL, ENERGY_PLACE, ENERGY_SHORT, LABELS, energyPlace, whereIn, goalLabel, goalRangeFor, goalStatus, progress } from '../lib/nutrition.ts'
import { fmt } from '../lib/format.ts'
import { api } from '../lib/api.ts'
import { ENERGY_BANDS } from '../types.ts'
import type { DayTotals, DayView, EnergyRanges, MacroRange, NutrientKey, ResolvedGoals } from '../types.ts'

interface TotalsProps extends DayTotals {
  goals: ResolvedGoals
  /**
   * Calories from alcohol in the day's food log (see alcoholCaloriesLogged):
   * a share of totals.calories, never added to it.
   */
  alcoholCalories?: number
  /** This day is marked as a holiday: still shown in full, but left out of week and month numbers. */
  holiday?: boolean
  /** Flip the holiday mark. No toggle is shown without it. */
  onHolidayChange?: (holiday: boolean) => void
  /** Log everything from the day before onto this day too. No button is shown without it. */
  onCopyYesterday?: () => void
  /** A copy is under way: the button waits. */
  copying?: boolean
  /** The day's week's calorie ranges (null: no BMR set). Without it, as with no BMR. */
  energy?: DayView['energy']
  /** The day, for asking the model for its week's ranges when they're missing. */
  date?: string
  /** The ranges came in: load the day again. */
  onEnergyWritten?: () => void
}

/** The grid under the calories: the floors to reach first, then carbs, counted with no goal. */
const MACROS: Exclude<NutrientKey, 'calories'>[] = ['protein', 'fat', 'fiber', 'carbs']

/** Marks a total that leaves out entries whose source didn't report it. */
function Partial({ count }: { count: number }) {
  if (!count) return null
  return (
    <span className="partial" title={`${count} item${count === 1 ? '' : 's'} missing this value`}>
      +?
    </span>
  )
}

/**
 * The day's totals. Calories have no goal: they're shown against the
 * week's calorie ranges from the model (maintenance, slow and fast fat
 * loss), with where the day stands among them -- a place, never a miss.
 * Protein, fat and fiber are floors, with so much "to go" until "Goal
 * met". Carbs are shown as a number, with no goal or bar.
 *
 * Alcohol is treated as a fourth macro: drinks are entered in the food log
 * like anything else, and the calorie bar colours the end of what is
 * already filled to show how much of the day's calories came from alcohol,
 * with a line giving the figure. Nothing is added to the total. The Alcohol
 * card's drink count is a separate tally and plays no part here.
 */
export default function Totals({ totals, missing, goals, alcoholCalories = 0, holiday = false, onHolidayChange, onCopyYesterday, copying = false, energy = null, date, onEnergyWritten }: TotalsProps) {
  const cal = totals.calories
  const alcohol = Math.round(Math.min(Math.max(0, alcoholCalories), Math.max(0, cal)))
  const ranges = energy?.ranges ?? null
  const asking = useEnergyRanges(energy, date, onEnergyWritten)
  // The range the day lands in, for the status line's color chip; none between ranges or past them.
  const landed = ranges && !holiday ? energyPlace(cal, ranges) : null
  const place = landed && (ENERGY_BANDS as readonly string[]).includes(landed) ? landed : null
  const calNote = holiday
    ? 'Holiday · not in week or month averages'
    : ranges
      ? cap(whereIn(cal, ranges))
      : asking.writing ? 'Working out calorie ranges for this week\'s plan…'
        : asking.error ? `No calorie ranges: ${asking.error}`
          : energy === null ? 'Add your BMR in Settings for calorie ranges' : ''

  return (
    <section className={`totals${holiday ? ' holiday' : ''}`} aria-label="Daily totals">
      <div className="cal-row">
        <div>
          <div className="cal-value">
            {fmt('calories', cal)}
            <Partial count={missing.calories} />
            <span className="cal-goal"> kcal</span>
          </div>
          {calNote && (
            <div className={`cal-place${place ? ` ${place}` : ''}`}>
              {calNote}{alcohol > 0 && <span className="cal-drinks"> · {alcohol} kcal from alcohol</span>}
            </div>
          )}
          {!holiday && !ranges && asking.error && (
            <button type="button" className="link-btn accent" onClick={asking.retry}>Try again</button>
          )}
        </div>
        {(onHolidayChange || onCopyYesterday) && (
          <div className="day-actions">
            {onCopyYesterday && (
              <button
                type="button"
                className="holiday-toggle"
                disabled={copying}
                onClick={onCopyYesterday}
                title="Log everything from the day before onto this day too: food, water, drinks, meditation and dog walks"
              >
                Copy from yesterday
              </button>
            )}
            {onHolidayChange && (
              <button
                type="button"
                className={`holiday-toggle${holiday ? ' on' : ''}`}
                aria-pressed={holiday}
                onClick={() => onHolidayChange(!holiday)}
                title={holiday ? 'Count this day again' : "Leave this day's food out of week and month averages"}
              >
                Holiday
              </button>
            )}
          </div>
        )}
      </div>
      {ranges && !holiday && (
        <CalorieScale value={cal} ranges={ranges}>
          <div className="cal-regen">
            <button
              type="button"
              className="holiday-toggle"
              disabled={asking.writing}
              onClick={asking.regenerate}
              title="Ask the model for this week's burn again, and redo the ranges from it"
            >
              {asking.writing ? 'Working out new ranges…' : 'Regenerate ranges'}
            </button>
            {asking.error && <span className="cal-regen-error" role="alert">{asking.error}</span>}
          </div>
        </CalorieScale>
      )}

      <div className="macro-grid">
        {MACROS.map((key) => {
          const range = goalRangeFor(goals, key)
          const status = range ? goalStatus(totals[key], range, 'g') : null
          return (
            <div key={key} className={`macro ${key}`}>
              <div className="macro-head">
                <span className="macro-name">{LABELS[key]}</span>
                <span className="macro-num">
                  {fmt(key, totals[key])}<Partial count={missing[key]} />
                  <span className="macro-goal">{range ? ` / ${goalLabel(range)}g` : ' g'}</span>
                </span>
              </div>
              {range && <Bar value={totals[key]} range={range} kind={key} />}
              {status
                ? <div className={`macro-status${status.met ? ' met' : ''}`}>{status.text}</div>
                : <div className="macro-status">No goal</div>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

interface BarProps {
  value: number
  range: MacroRange
  kind: NutrientKey
  /** A share of `value` to pick out in its own colour, at the end of the fill (the day's drinks, on the calorie bar). Adds no length. */
  part?: number
  partLabel?: string
}

export function Bar({ value, range, kind, part = 0, partLabel }: BarProps) {
  const pct = Math.round(progress(value, range.max) * 100)
  // Where the rest of the value ends and the picked-out share begins.
  const restPct = part > 0 ? Math.round(progress(value - part, range.max) * 100) : pct
  const partPct = pct - restPct
  // A bottom-of-range tick only means something when there is a range.
  const minPct = range.min > 0 && range.min < range.max ? Math.round(progress(range.min, range.max) * 100) : 0
  return (
    <div
      className={`bar ${kind}`}
      role="progressbar"
      aria-label={LABELS[kind]}
      aria-valuemin={0}
      aria-valuemax={range.max}
      aria-valuenow={Math.round(value)}
      aria-valuetext={part > 0 ? `${Math.round(value)}, ${Math.round(part)} of it ${partLabel ?? ''}`.trim() : undefined}
    >
      <div className="bar-fill" style={{ width: `${pct}%` }} />
      {partPct > 0 && <div className="bar-part" data-testid="bar-part" style={{ left: `${restPct}%`, width: `${partPct}%` }} />}
      {minPct > 0 && <div className="bar-min-tick" style={{ left: `${minPct}%` }} />}
    </div>
  )
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Ask the model for the week's calorie ranges when the day's week has none
 * yet (a BMR set, the plan new or changed): once per day per visit, so a
 * failure doesn't loop, then load the day again.
 */
function useEnergyRanges(energy: DayView['energy'], date: string | undefined, onWritten: (() => void) | undefined): {
  writing: boolean; error: string | null; retry: () => void; regenerate: () => void
} {
  const [writing, setWriting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attempted = useRef<string | null>(null)
  const write = (redo = false): void => {
    if (!date) return
    setWriting(true)
    setError(null)
    api.writeEnergy(date, date, redo)
      .then(() => onWritten?.(), (err: Error) => setError(err.message))
      .finally(() => setWriting(false))
  }
  useEffect(() => {
    if (!energy?.missing || !date || attempted.current === date) return
    attempted.current = date
    write()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [energy?.missing, date])
  return { writing, error, retry: () => write(), regenerate: () => write(true) }
}

/**
 * The day's calories against the week's ranges: a lane per range
 * (maintenance on top, fast fat loss at the bottom), a line down through them
 * where the day stands, and an axis under them with the ranges' edges and,
 * under each range, its name. The scale is zoomed to the ranges so they're
 * wide enough to read; a day well short of them (say, the morning) pulls the
 * left end down to show it.
 */
function CalorieScale({ value, ranges, children }: { value: number; ranges: EnergyRanges; children?: ReactNode }) {
  // From zero, so where the day sits along the axis is honest: the left end is nothing eaten, not a cut-off.
  const lo = 0
  const hi = Math.max(ranges.maintenance.max + 200, value + 100)
  const at = (v: number): number => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))
  const n = (v: number): string => Math.round(v).toLocaleString()
  // The edges, low to high: where one range ends the next begins, so four of them (more, for older ranges with gaps).
  const edges = [...new Set([0, ...[...ENERGY_BANDS].reverse().flatMap((b) => [ranges[b].min, ranges[b].max])])]
  return (
    <div className="cal-scale">
      <div
        className="cal-lanes"
        role="meter"
        aria-label="Calories"
        aria-valuemin={Math.round(lo)}
        aria-valuemax={Math.round(hi)}
        aria-valuenow={Math.round(value)}
        aria-valuetext={`${Math.round(value)} kcal, ${ENERGY_PLACE[energyPlace(value, ranges)]}`}
      >
        {ENERGY_BANDS.map((b) => {
          const from = at(ranges[b].min)
          const to = at(ranges[b].max)
          return (
            <div key={b} className={`cal-lane ${b}`} title={`${ENERGY_LABEL[b]}: ${n(ranges[b].min)}–${n(ranges[b].max)} kcal`}>
              <span className="cal-lane-bar" style={{ left: `${from}%`, width: `${to - from}%` }} />
            </div>
          )
        })}
        <span className="cal-today" style={{ left: `${at(value)}%` }} aria-hidden="true" />
        {/* Near zero the number would hang off the card's left edge, so there it starts at the line instead. */}
        <span className={`cal-today-val${at(value) < 4 ? ' start' : ''}`} style={{ left: `${at(value)}%` }} aria-hidden="true">{n(value)}</span>
      </div>
      <div className="cal-axis" aria-hidden="true">
        {edges.map((e, i) => (
          <span key={e} className={i > 0 && i < edges.length - 1 ? 'mid' : undefined} style={{ left: `${at(e)}%` }}>{n(e)}</span>
        ))}
      </div>
      {/* Each range's name under the middle of its span, lowest first like the axis. */}
      <div className="cal-axis-names" aria-hidden="true">
        {[...ENERGY_BANDS].reverse().map((b) => (
          <span key={b} className={`cal-axis-name ${b}`} style={{ left: `${(at(ranges[b].min) + at(ranges[b].max)) / 2}%` }}>
            {ENERGY_SHORT[b]}
          </span>
        ))}
      </div>
      {/* On a narrow card the ranges are too close to name or number on the axis, so a key takes over. */}
      <div className="cal-key" aria-hidden="true">
        {[...ENERGY_BANDS].reverse().map((b) => (
          <span key={b} className={b}>{ENERGY_SHORT[b]} <span className="cal-key-num">{n(ranges[b].min)}–{n(ranges[b].max)}</span></span>
        ))}
      </div>
      {children}
    </div>
  )
}

