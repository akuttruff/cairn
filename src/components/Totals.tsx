import { LABELS, OVER_IS_BAD, goalLabel, goalRangeFor, goalStatus, progress } from '../lib/nutrition.ts'
import { fmt } from '../lib/format.ts'
import type { DayTotals, MacroRange, NutrientKey, ResolvedGoals } from '../types.ts'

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
 * The day against its goals. Each goal says which way it points -- "max"
 * for calories, the one to stay under, "min" for the ones to reach
 * (protein, fat, fiber) -- and the line under each bar says where the day
 * stands in those terms: so much left or over a max, so much to go to a
 * min, or met. Carbs are shown as a number, with no goal or bar.
 *
 * Alcohol is treated as a fourth macro: drinks are entered in the food log
 * like anything else, and the calorie bar colours the end of what is
 * already filled to show how much of the day's calories came from alcohol,
 * with a line giving the figure. Nothing is added to the total. The Alcohol
 * card's drink count is a separate tally and plays no part here.
 */
export default function Totals({ totals, missing, goals, alcoholCalories = 0, holiday = false, onHolidayChange, onCopyYesterday, copying = false }: TotalsProps) {
  const cal = totals.calories
  const calStatus = goalStatus('calories', cal, goals.calories)
  const alcohol = Math.round(Math.min(Math.max(0, alcoholCalories), Math.max(0, cal)))

  return (
    <section className={`totals${holiday ? ' holiday' : ''}`} aria-label="Daily totals">
      <div className="cal-row">
        <div>
          <div className="cal-value">
            {fmt('calories', cal)}
            <Partial count={missing.calories} />
            <span className="cal-goal"> / {goalLabel('calories', goals.calories)} kcal</span>
          </div>
          <div className={`cal-left${calStatus.bad && !holiday ? ' over' : ''}`}>
            {holiday ? 'Holiday · not in week or month averages' : calStatus.text}
          </div>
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
      <Bar value={cal} range={goals.calories} kind="calories" part={alcohol} partLabel="from alcohol" />
      {alcohol > 0 && (
        <div className="cal-drinks">
          <span className="cal-drinks-key" aria-hidden="true" />
          {alcohol} kcal from alcohol
        </div>
      )}

      <div className="macro-grid">
        {MACROS.map((key) => {
          const range = goalRangeFor(goals, key)
          const status = range ? goalStatus(key, totals[key], range, 'g') : null
          return (
            <div key={key} className={`macro ${key}`}>
              <div className="macro-head">
                <span className="macro-name">{LABELS[key]}</span>
                <span className="macro-num">
                  {fmt(key, totals[key])}<Partial count={missing[key]} />
                  <span className="macro-goal">{range ? ` / ${goalLabel(key, range)}g` : ' g'}</span>
                </span>
              </div>
              {range && <Bar value={totals[key]} range={range} kind={key} />}
              {status
                ? <div className={`macro-status${status.bad ? ' over' : status.met ? ' met' : ''}`}>{status.text}</div>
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
  const over = OVER_IS_BAD.has(kind) && value > range.max
  return (
    <div
      className={`bar ${kind}${over ? ' over' : ''}`}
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
