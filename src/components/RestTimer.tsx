import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import { chime } from '../lib/chime.ts'
import { adjustRest, getRest, REST_STEP_S, stopRest, subscribeRest } from '../lib/restTimer.ts'

/** How long "Rest over" stays up before the bar goes. */
const OVER_SHOW_MS = 6000
/** Only chime if the end came while the app was open, not on coming back to it long after. */
const CHIME_WITHIN_MS = 3000
/** The last seconds that each get a pip. */
const PIPS = 3

function clock(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Keeps the screen on while resting, so the phone on the bench doesn't lock
 * and the chime can play. The lock is let go whenever the page is hidden, so
 * it's asked for again on coming back.
 */
function useWakeLock(on: boolean): void {
  useEffect(() => {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
    if (!on || !wl) return undefined
    let lock: { release: () => Promise<void> } | null = null
    let gone = false
    const ask = (): void => {
      if (document.visibilityState !== 'visible') return
      wl.request('screen').then((l) => { if (gone) void l.release(); else lock = l }, () => { /* not allowed: fine */ })
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', ask)
      void lock?.release().catch(() => { /* already gone */ })
    }
  }, [on])
}

/** The rest between sets, counting down above the section tabs. Nothing when there's no rest. */
export default function RestTimer() {
  const rest = useSyncExternalStore(subscribeRest, getRest)
  const [now, setNow] = useState(() => Date.now())
  const chimed = useRef<number | null>(null)

  useEffect(() => {
    if (!rest) return undefined
    const tick = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(tick)
  }, [rest])

  const over = rest !== null && now >= rest.endsAt
  // Capped at the whole rest: `now` can be up to a tick old when a rest has just started.
  const left = rest === null ? 0 : Math.min(rest.total, Math.max(0, Math.ceil((rest.endsAt - now) / 1000)))

  // A pip for each of the last three seconds, so the end doesn't take you by surprise mid-podcast.
  const pipped = useRef<string | null>(null)
  useEffect(() => {
    if (!rest || over || left < 1 || left > PIPS) return
    const which = `${rest.endsAt}:${left}`
    if (pipped.current === which) return
    pipped.current = which
    chime('tick')
  }, [rest, over, left])

  useEffect(() => {
    if (!rest || !over) return
    const late = now - rest.endsAt
    if (late > OVER_SHOW_MS) { stopRest(); return }
    if (chimed.current !== rest.endsAt) {
      chimed.current = rest.endsAt
      if (late <= CHIME_WITHIN_MS) {
        chime('go')
        try { navigator.vibrate?.([200, 100, 200]) } catch { /* no buzz here */ }
      }
    }
  }, [rest, over, now])

  useWakeLock(rest !== null && !over)

  if (!rest) return null
  const share = Math.min(1, left / rest.total)
  return (
    <section className={`rest-bar${over ? ' over' : ''}`} aria-label="Rest timer">
      <div className="rest-fill" style={{ transform: `scaleX(${share})` }} aria-hidden="true" />
      <div className="rest-text">
        <span className="rest-label">{over ? 'Rest over' : `Rest · ${rest.label}`}</span>
        {over
          ? <span className="rest-time" role="status">Next set</span>
          : <span className="rest-time" role="timer" aria-label={`${clock(left)} left`}>{clock(left)}</span>}
      </div>
      {!over && (
        <>
          <button type="button" className="rest-btn" aria-label={`${REST_STEP_S} seconds less`} onClick={() => adjustRest(-REST_STEP_S)}>
            <Minus size={20} aria-hidden="true" />{REST_STEP_S}
          </button>
          <button type="button" className="rest-btn" aria-label={`${REST_STEP_S} seconds more`} onClick={() => adjustRest(REST_STEP_S)}>
            <Plus size={20} aria-hidden="true" />{REST_STEP_S}
          </button>
        </>
      )}
      <button type="button" className="rest-btn rest-skip" aria-label={over ? 'Dismiss' : 'Skip rest'} onClick={stopRest}>
        {over ? <X size={24} aria-hidden="true" /> : 'Skip'}
      </button>
    </section>
  )
}
