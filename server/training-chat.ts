import { chatText, chooseModel, extractJson } from './research.ts'
import { describeGear, shortDate } from './store/training.ts'
import type { ActivePlan, TrainingStore } from './store/training.ts'
import { BANK_OPS, DROP_OPS, OVERRIDE_OPS, RECORD_OPS, REVISION_OPS } from '../src/types.ts'
import type { CoachMessage, CoachStats, CoachStatus, Equipment, Place, PlanEdit, PlanProposal, Settings, TrainingSchema, TrainingSession } from '../src/types.ts'
import type { ChatProgress } from './research.ts'
import { addDays, daysBetween, isDateString } from '../src/lib/nutrition.ts'
import { cleanEquipment, cleanItemIn, cleanSchema, cleanSessionIn, isObj } from '../src/lib/training/schema.ts'
import { isRevision, reviseSchema } from '../src/lib/training/edits.ts'
import type { OverrideEdit, RevisionEdit } from '../src/lib/training/edits.ts'
import { weekOf, weekSequence } from '../src/lib/training/resolve.ts'
import { MOVEMENTS } from '../src/lib/training/movements.ts'
import { findWod, viewWod } from '../src/lib/training/bank.ts'
import { WOD_BANK } from '../src/lib/training/wods.ts'
import { outline } from './training-gen.ts'

/**
 * The training coach: a conversation about the plan with the local model.
 * It answers questions and gives feedback, and when asked for a change it
 * proposes typed edits -- one-off changes for some days, lasting changes
 * from a week on, or a rewrite of the rest of the plan. The code checks
 * every edit and works out what it would do by trying it and rolling it
 * back; nothing changes until the person applies it.
 */

export const COACH_TIMEOUT_MS = 5 * 60_000
/** Room for a model that thinks before it answers (the big Qwen can't be told not to). */
export const COACH_MAX_TOKENS = 12_000
/** How far ahead the coach sees the plan day by day. */
const AHEAD_DAYS = 14
const BEHIND_DAYS = 7
/** The longest a one-off change can run. */
const MAX_RANGE_DAYS = 42
const HISTORY = 12

export const EDIT_SPEC = `Edits (only when the person wants the plan changed; otherwise "edits": []):
One-off changes for some days (the plan itself stays as it is):
  { "op": "move", "sessionId": id, "from": date, "to": date }          do a session on another day
  { "op": "skip", "date": date, "sessionId"?: id }                      skip one session, or the whole day
      without a sessionId the day becomes a REST DAY: nothing planned, shown as "Rest", not counted as missed.
      The way to make any day a rest day, past days included (a holiday, a sick day, a day off taken on purpose).
  { "op": "load", "from": date, "to": date, "factor": 0.5-1.2, "lifts"?: [lift ids] }   lighter or heavier weights
  { "op": "swap", "from": date, "to": date, "itemId": id, "item": Item }   a stand-in for an item over some days
  { "op": "equipment", "from": date, "to": date, "equipment": { "gear": [...], "dumbbells": [lb], "kettlebells": [lb] } }   traveling
  { "op": "extra", "from": date, "to": date, "session": { "id", "title", "kind", "items": [Item] } }   a session on those days only, on top of the plan:
      the way to put something that isn't on the plan onto a day -- a class, a ride, a walk (from = to = that day). Minutes can be one number:
      e.g. { "op": "extra", "from": "2026-11-04", "to": "2026-11-04", "session": { "id": "pilates", "title": "Pilates", "kind": "pilates", "items": [{ "id": "pilates", "name": "Pilates", "minutes": 20 }] } }
Lasting changes to the plan from a week on (fromWeek defaults to the current week; an earlier week corrects what has already happened):
  { "op": "setWeeks", "itemId": id, "weeks": { "<week>": sets, ... } }   NEW SETS, WEIGHTS OR MINUTES FOR AN ITEM: the way to change reps, sets, weights or how long.
      Give only the weeks that change; the item's other weeks stay as they are. Past weeks can be corrected too.
      e.g. today 3x5 at 35 and building from there:  { "op": "setWeeks", "itemId": "overhead-squat-wed", "weeks": { "0": "3x5@35", "1": "4x5@40", "2": "4x5@45" } }
      A timed item (shown as "20 min") takes minutes as numbers: { "op": "setWeeks", "itemId": "wed-bike", "weeks": { "2": 25, "3": 25 } }
  { "op": "setNotes", "itemId": id, "notes": "what to do, in a sentence or two" }   AN ITEM'S DESCRIPTION (shown under its name, "How to"), every week;
      for only some days, "swap" in the same item with new notes
  { "op": "renameItem", "itemId": id, "name": "Bike intervals" }   AN ITEM'S NAME, every week (the same item, its logs kept).
      A session's title and its items' names are separate: a word to drop may be in either, so check both.
      Saying you'll change something is not changing it: the edits are the change.
  { "op": "setKind", "sessionId": id, "kind": activity }   which activity a session logs as (one of the Activities), every week
  { "op": "orderItems", "sessionId": id, "itemIds": [every item id of the session, in the new order] }   the order a session's items come in
  { "op": "setPlan", "name"?: "...", "goals"?: "...", "deloadWeeks"?: [weeks], "testWeek"?: n | null }   the plan's name, goals, deload weeks, test week;
      give only what changes. Goals are the whole new text (they replace the old).
  { "op": "setLift", "liftId": id, "name"?: "Front squat", "increment"?: 1 | 1.25 | 2.5 | 5 | 10 }   a new lift to track (name and increment),
      or a new name or weight step (lb) for one the plan has. A new lift can be used by items in the same edits.
Taking back a one-off change already in place (listed under "One-off changes already in place" with its [change id]):
  { "op": "dropChange", "changeId": id }   e.g. un-skip a day, end a stand-in, take an extra session off
  { "op": "replaceItem", "itemId": id, "item": Item, "fromWeek"?: n }   a different exercise in its place (keep its "lift" as it was unless that changes too)
  { "op": "addItem", "sessionId": id, "item": Item, "fromWeek"?: n, "toWeek"?: n }
  { "op": "removeItem", "itemId": id, "fromWeek"?: n }
  { "op": "addSession", "weekday": 1-7 (7 = Sunday), "session": { "id", "title", "kind", "items": [Item] }, "fromWeek"?: n, "toWeek"?: n }
      toWeek ends an addition: toWeek = fromWeek adds it for that one week only; without it, it runs to the end of the plan. For one day, use "extra".
      A session's title says what's in it, the way the plan's do ("Back squat + deadlift", "Strict press") -- never "Strength session" or "Workout".
  { "op": "removeSession", "sessionId": id, "fromWeek"?: n }
  { "op": "moveSession", "sessionId": id, "toWeekday": 1-7, "fromWeek"?: n }
  { "op": "renameSession", "sessionId": id, "title": "Overhead squat", "fromWeek"?: n, "toWeek"?: n }   a session's name, when what's in it has changed;
      with no weeks, for every week; with them, only those weeks (a session whose items differ in some weeks)
  { "op": "setOptional", "sessionId"?: id, "itemId"?: id, "optional": true | false }   nice to do, not needed for the day to count as done
Changes to the RECORD -- what was logged -- not the plan (use these to untick or tick off what was done):
  { "op": "removeWorkout", "workoutId": id }            take a workout off the Workouts card (and untick its session, if it came from one)
  { "op": "unlogSession", "date": date, "sessionId": id }   untick a session that was ticked off by mistake
  { "op": "logSession", "date": date, "sessionId": id }     tick a whole session off as done
The WOD bank and where the gear is:
  { "op": "addWod", "wod": Wod }        a new WOD for the bank (Wod as below, movements from the movement ids)
  { "op": "hideWod", "wodId": id }      take a bank WOD out of the picks;  { "op": "showWod", "wodId": id } brings it back
  { "op": "setPlaces", "places": [{ "name": "Garage", "gear": [...], "dumbbells": [lb], "kettlebells": [lb] }] }
      where the gear is, room by room: a WOD is then only offered if ONE place has everything it needs. Gear names:
      barbell, plates, bumpers, rack, dumbbells, kettlebells, pullup-bar, rings, bands, ab-mat, jump-rope, bike, rower, box.
  Wod = { "id", "name", "format": "rft"|"amrap"|"emom"|"chipper"|"ladder"|"intervals", "minutes": n, "rounds"?: n, "scheme"?: [21,15,9],
          "text"?: string, "parts": [{ "move": movement id, "amount"?: n, "weight"?: lb }] }
A rewrite of the rest of the plan, when the person asks for one or for something bigger than a few edits:
  { "op": "rewrite", "instruction": "what to change, in a sentence or two", "fromWeek": n }   (alone, no other edits)
Sets are written the way the plan reads them: "3x5@35" is 3 sets of 5 at 35 lb, "5@35, 5@40, 3@45" lists them one by one,
  "3x5@70%" is 70% of the lift's PR (needs a "lift"), "4x10" has no weight, "3x30s" is held for seconds, "max" is as many as possible.
Item = { "id": new unique id, "name", "lift"?: lift id, "notes"?, "onlyWeeks"?: [from, to], and exactly one of:
  "sets": "3x5@35"                                   the same sets every week
  "weeks": { "0": "3x5@35", "1": "4x5@40", ... }     sets that change week to week (a week left out has none)
  "progression": {...} as in the schema, "minutes": { "<week>": n }, "wod": { "maxMinutes": n, "focus"?: [focus tags] }, "check": true }
  An item has only these fields; anything else is an error.
  WOD focus tags are ONLY "upper" (pulling and pushing: pull-ups, ring rows, push-ups, presses), "legs", "full", "bike", "core";
  a slot is offered WODs that use those. To change a slot's focus, replaceItem it with the same item and the new "wod".
Dates are YYYY-MM-DD, any day of the plan -- past days too, when the person wants the record to match what they actually did.
Use only the session ids, item ids and lift ids shown.`

/** Words a model reaches for in place of the WOD focus tags. */
const FOCUS_ALIASES: Record<string, string> = {
  pull: 'upper', pulling: 'upper', push: 'upper', pushing: 'upper', gymnastics: 'upper', arms: 'upper', back: 'upper', shoulders: 'upper', chest: 'upper',
  leg: 'legs', lower: 'legs', squat: 'legs', squats: 'legs', 'full-body': 'full', 'full body': 'full', fullbody: 'full',
  cardio: 'bike', engine: 'bike', conditioning: 'bike', abs: 'core', midline: 'core',
}

/** A WOD slot's focus in the tags the schema knows: "pull" read as "upper", duplicates dropped. */
function tidyFocus(item: unknown): void {
  const wod = (item as { wod?: { focus?: unknown } } | null)?.wod
  if (!wod || !Array.isArray(wod.focus)) return
  wod.focus = [...new Set(wod.focus.map((f) => (typeof f === 'string' ? FOCUS_ALIASES[f.trim().toLowerCase()] ?? f.trim().toLowerCase() : f)))]
}

/** "reps" and "weight" written on the item itself, as one group of sets: read as its sets, the short way. */
function tidySets(item: unknown): void {
  const o = item as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || (o.sets !== undefined && typeof o.sets !== 'number') || o.weeks !== undefined || o.progression !== undefined) return
  const reps = o.reps
  if (typeof reps !== 'number' && reps !== 'max') return
  const count = typeof o.sets === 'number' ? o.sets : typeof o.setCount === 'number' ? o.setCount : 1
  const weight = typeof o.weight === 'number' ? `@${o.weight}` : ''
  o.sets = `${count}x${reps}${weight}`
  delete o.reps
  delete o.weight
  delete o.setCount
}

/** The model's edits, tidied: `type` read as `op`, WOD focus words read as tags, and anything that isn't an object dropped. */
function normalize(raw: unknown): PlanEdit[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((e) => e && typeof e === 'object').map((e) => {
    const o = { ...(e as Record<string, unknown>) }
    if (typeof o.op !== 'string' && typeof o.type === 'string') o.op = o.type
    delete o.type
    tidyFocus(o.item)
    tidySets(o.item)
    const session = o.session as { items?: unknown[] } | undefined
    if (Array.isArray(session?.items)) session.items.forEach((i) => { tidyFocus(i); tidySets(i) })
    return o as unknown as PlanEdit
  })
}

type RecordEdit = Extract<PlanEdit, { op: (typeof RECORD_OPS)[number] }>
type DropEdit = Extract<PlanEdit, { op: (typeof DROP_OPS)[number] }>

/** Titles that say a session happens but not what's in it. */
const GENERIC_TITLE = /^(?:(?:extra|new|another|bonus|make-?up|short|quick)\s+)?(?:strength|lifting|weights?|training|workout|session|exercise|conditioning|cardio)(?:\s+(?:session|workout|day|block))?$|^$/i
type BankEdit = Extract<PlanEdit, { op: 'addWod' | 'hideWod' | 'showWod' }>

interface Checked { places: Place[] | null; bank: BankEdit[]; records: RecordEdit[]; drops: DropEdit[]; overrides: OverrideEdit[]; revisions: RevisionEdit[]; rewrite: Extract<PlanEdit, { op: 'rewrite' }> | null; revised: TrainingSchema | null; errors: string[] }

/** Every edit checked against the plan as it stands; readable errors for the model when anything's off. */
export function checkEdits(training: TrainingStore, plan: ActivePlan, edits: PlanEdit[], today: string, settings: Settings): Checked {
  const errors: string[] = []
  const out: Checked = { places: null, bank: [], records: [], drops: [], overrides: [], revisions: [], rewrite: null, revised: null, errors }
  const ctx = { kinds: settings.workoutKinds.map((k) => k.id), equipment: settings.equipment }
  const end = plan.summary.endDate
  // Any day of the plan, past ones too: the record should match what was actually done.
  const inPlan = (d: unknown): d is string => typeof d === 'string' && isDateString(d) && d >= plan.schema.startDate && d <= end
  const where = (i: number, e: PlanEdit): string => `edit ${i + 1} (${e.op})`
  const itemIds = new Set(plan.schema.days.flatMap((d) => d.sessions.flatMap((s) => s.items.map((i) => i.id))))
  const current = weekOf(plan.schema, today, plan.repeats)?.week ?? plan.schema.firstWeek
  const ticks: { w: string; record: RecordEdit }[] = []
  // An extra session's ids stay clear of the plan's and of other extras', so logging one never ticks off another.
  const extras = (list: OverrideEdit[]): TrainingSession[] => list.flatMap((o) => (o.op === 'extra' ? [o.session] : []))
  const sessionIds = new Set(plan.schema.days.flatMap((d) => d.sessions.map((s) => s.id)))
  const takenItemIds = new Set(itemIds)
  for (const s of extras(plan.overrides.map((o) => o.edit))) {
    sessionIds.add(s.id)
    for (const x of s.items) takenItemIds.add(x.id)
  }
  const weeks = Array.from({ length: plan.schema.weeks - plan.schema.firstWeek + 1 }, (_, k) => String(plan.schema.firstWeek + k))

  edits.forEach((e, i) => {
    const w = where(i, e)
    const ops: string[] = [...OVERRIDE_OPS, ...REVISION_OPS, ...RECORD_OPS, ...DROP_OPS, ...BANK_OPS, 'rewrite']
    if (!e || typeof e.op !== 'string' || !ops.includes(e.op)) {
      errors.push(`edit ${i + 1}: op must be one of ${ops.join(', ')}`)
      return
    }
    if (e.op === 'rewrite') {
      if (edits.length > 1) errors.push(`${w}: a rewrite goes alone, with no other edits`)
      if (typeof e.instruction !== 'string' || !e.instruction.trim()) errors.push(`${w}: instruction says what to change`)
      if (!Number.isInteger(e.fromWeek) || e.fromWeek < plan.schema.firstWeek || e.fromWeek > plan.schema.weeks) errors.push(`${w}: fromWeek must be from ${plan.schema.firstWeek} to ${plan.schema.weeks}`)
      else out.rewrite = { op: 'rewrite', instruction: e.instruction.trim().slice(0, 500), fromWeek: e.fromWeek }
      return
    }
    if (isRevision(e)) {
      // Named by what's in it, like the plan's sessions, so the week reads the same way throughout.
      const title = e.op === 'addSession' ? e.session?.title : e.op === 'renameSession' ? e.title : undefined
      if (title !== undefined && GENERIC_TITLE.test(title?.trim() ?? '')) {
        errors.push(`${w}: title "${title}" says nothing -- name the session by what's in it, e.g. "Back squat + deadlift"`)
        return
      }
      out.revisions.push(e)
      return
    }
    if (e.op === 'dropChange') {
      if (!plan.overrides.some((o) => o.id === e.changeId)) errors.push(`${w}: there's no one-off change "${e.changeId}"; they're listed with their [change id]`)
      else if (out.drops.some((d) => d.changeId === e.changeId)) errors.push(`${w}: "${e.changeId}" is already taken back in these edits`)
      else out.drops.push({ op: 'dropChange', changeId: e.changeId })
      return
    }
    if (e.op === 'setPlaces') {
      const cleaned = cleanEquipment({ places: e.places })
      if (!cleaned.places?.length) errors.push(`${w}: places needs at least one place with gear in it`)
      else out.places = cleaned.places
      return
    }
    if (e.op === 'addWod' || e.op === 'hideWod' || e.op === 'showWod') { out.bank.push(e); return }
    if (e.op === 'removeWorkout') {
      if (typeof e.workoutId !== 'string' || !training.workoutDate(e.workoutId)) errors.push(`${w}: there's no logged workout "${e.workoutId}"`)
      else out.records.push({ op: 'removeWorkout', workoutId: e.workoutId })
      return
    }
    if (e.op === 'unlogSession' || e.op === 'logSession') {
      if (!inPlan(e.date)) { errors.push(`${w}: date must be within the plan, ${plan.schema.startDate} to ${end}`); return }
      // Whether the session is there is asked once every edit is in: one added in the same edits can be ticked off.
      const record = { op: e.op, date: e.date, sessionId: e.sessionId }
      ticks.push({ w, record })
      out.records.push(record)
      return
    }
    const range = (from: unknown, to: unknown): boolean => {
      if (!inPlan(from) || !inPlan(to)) { errors.push(`${w}: dates must be within the plan, ${plan.schema.startDate} to ${end}`); return false }
      if (to < from) { errors.push(`${w}: "to" is before "from"`); return false }
      if (daysBetween(from, to) > MAX_RANGE_DAYS) { errors.push(`${w}: at most ${MAX_RANGE_DAYS} days; for longer, change the plan itself`); return false }
      return true
    }
    switch (e.op) {
      case 'move': {
        if (!inPlan(e.from) || !inPlan(e.to) || e.from === e.to) { errors.push(`${w}: from and to must be two different days within the plan`); return }
        if (!training.planOf(plan, e.from).some((s) => s.id === e.sessionId)) { errors.push(`${w}: there's no session "${e.sessionId}" on ${e.from}`); return }
        if (sessionIds.has(e.sessionId) && !plan.schema.days.some((d) => d.sessions.some((s) => s.id === e.sessionId))) {
          errors.push(`${w}: "${e.sessionId}" is an extra session: skip it on ${e.from} and add it as an extra on ${e.to}`)
          return
        }
        out.overrides.push({ op: 'move', sessionId: e.sessionId, from: e.from, to: e.to })
        return
      }
      case 'skip': {
        if (!inPlan(e.date)) { errors.push(`${w}: date must be within the plan, ${plan.schema.startDate} to ${end}`); return }
        if (e.sessionId && !training.planOf(plan, e.date).some((s) => s.id === e.sessionId)) { errors.push(`${w}: there's no session "${e.sessionId}" on ${e.date}`); return }
        out.overrides.push({ op: 'skip', date: e.date, ...(e.sessionId ? { sessionId: e.sessionId } : {}) })
        return
      }
      case 'load': {
        if (!range(e.from, e.to)) return
        if (typeof e.factor !== 'number' || e.factor < 0.5 || e.factor > 1.2) { errors.push(`${w}: factor must be 0.5 to 1.2 (0.9 is 10% lighter)`); return }
        const unknown = (e.lifts ?? []).filter((l) => !plan.schema.lifts.some((x) => x.id === l))
        if (unknown.length) { errors.push(`${w}: unknown lifts ${unknown.join(', ')}; the lifts are ${plan.schema.lifts.map((l) => l.id).join(', ')}`); return }
        out.overrides.push({ op: 'load', from: e.from, to: e.to, factor: Math.round(e.factor * 100) / 100, ...(e.lifts?.length ? { lifts: e.lifts } : {}) })
        return
      }
      case 'swap': {
        if (!range(e.from, e.to)) return
        if (!itemIds.has(e.itemId)) { errors.push(`${w}: there's no item "${e.itemId}"`); return }
        // A stand-in on days the item isn't on changes nothing: say where it is.
        // On the plan that day, or already stood in for there (a newer stand-in replaces that one).
        const on = (d: string): boolean => training.planOf(plan, d).some((s) => s.items.some((x) => x.id === e.itemId))
          || plan.overrides.some((o) => o.edit.op === 'swap' && o.edit.itemId === e.itemId && d >= o.edit.from && d <= o.edit.to)
        let hit = false
        for (let d = e.from; d <= e.to && !hit; d = addDays(d, 1)) hit = on(d)
        if (!hit) {
          let next: string | null = null
          for (let d = today; d <= end && !next; d = addDays(d, 1)) if (on(d)) next = d
          errors.push(`${w}: "${e.itemId}" isn't on the plan from ${e.from} to ${e.to}${next ? `; it's next on ${shortDate(next)} ${next}` : ''}`)
          return
        }
        const raw = e.item && typeof e.item === 'object' ? { ...e.item } : e.item
        if (raw && typeof raw === 'object' && (!raw.id || itemIds.has(raw.id))) raw.id = `${e.itemId}-swap-${e.from}`.slice(0, 40)
        const { item, errors: bad } = cleanItemIn(raw, plan.schema, ctx)
        if (!item) { errors.push(...bad.map((b) => `${w}: ${b}`)); return }
        out.overrides.push({ op: 'swap', from: e.from, to: e.to, itemId: e.itemId, item })
        return
      }
      case 'equipment': {
        if (!range(e.from, e.to)) return
        out.overrides.push({ op: 'equipment', from: e.from, to: e.to, equipment: cleanEquipment(e.equipment) })
        return
      }
      case 'extra': {
        if (!range(e.from, e.to)) return
        if (!isObj(e.session)) { errors.push(`${w}: session must be { "id", "title", "kind", "items": [Item] }`); return }
        const raw: Record<string, unknown> = { ...e.session }
        const title = typeof raw.title === 'string' ? raw.title.trim() : ''
        if (GENERIC_TITLE.test(title)) { errors.push(`${w}: title "${title}" says nothing -- name the session by what's in it, e.g. "Pilates" or "Easy ride"`); return }
        // Ids clear of the plan's, the way a stand-in's are: the date makes them so.
        const clear = (id: unknown, taken: Set<string>, fallback: string): string => {
          const base = typeof id === 'string' && id ? id : fallback
          return (taken.has(base) ? `${base}-${e.from}` : base).slice(0, 40)
        }
        raw.id = clear(raw.id, sessionIds, title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'extra')
        if (Array.isArray(raw.items)) {
          raw.items = raw.items.map((rawItem) => {
            if (!isObj(rawItem)) return rawItem
            const item: Record<string, unknown> = { ...rawItem, id: clear(rawItem.id, takenItemIds, String(raw.id)) }
            // A one-off's minutes are the same whatever week its day falls in.
            const m = item.minutes
            const one = typeof m === 'number' ? m : isObj(m) && Object.keys(m).length === 1 ? Object.values(m)[0] : undefined
            if (one !== undefined) item.minutes = Object.fromEntries(weeks.map((wk) => [wk, one]))
            return item
          })
        }
        const { session, errors: bad } = cleanSessionIn(raw, plan.schema, ctx)
        if (!session) { errors.push(...bad.map((b) => `${w}: ${b}`)); return }
        sessionIds.add(session.id)
        for (const x of session.items) takenItemIds.add(x.id)
        out.overrides.push({ op: 'extra', from: e.from, to: e.to, session })
        return
      }
    }
  })
  // The ticks, against the plan as these edits leave it.
  if (ticks.length) {
    const after = withPending(plan, out.overrides, out.drops)
    for (const { w, record } of ticks) {
      if (record.op === 'removeWorkout' || training.planOf(after, record.date).some((s) => s.id === record.sessionId)) continue
      errors.push(`${w}: there's no session "${record.sessionId}" on ${record.date}`)
      out.records = out.records.filter((r) => r !== record)
    }
  }
  // With new places, the schema (its WOD slots, new WODs) is checked against them.
  const gear: Equipment = out.places ? cleanEquipment({ places: out.places }) : ctx.equipment
  if (out.revisions.length || out.bank.length) {
    const { schema, errors: bad } = reviseSchema(plan.schema, out.revisions, current)
    errors.push(...bad)
    for (const b of out.bank) {
      if (b.op === 'addWod') {
        if (!b.wod || typeof b.wod !== 'object') { errors.push('addWod: needs a wod'); continue }
        if (findWod(b.wod.id, schema.wods)) { errors.push(`addWod: there's already a WOD "${b.wod.id}"`); continue }
        schema.wods = [...(schema.wods ?? []), b.wod]
      } else if (!findWod(b.wodId, schema.wods)) errors.push(`${b.op}: there's no WOD "${b.wodId}"`)
      else if (b.op === 'hideWod') schema.hiddenWods = [...new Set([...(schema.hiddenWods ?? []), b.wodId])]
      else schema.hiddenWods = (schema.hiddenWods ?? []).filter((x) => x !== b.wodId)
    }
    if (!errors.length) {
      const whole = cleanSchema(schema, { ...ctx, equipment: gear })
      if (whole.schema) out.revised = whole.schema
      else errors.push(...whole.errors.map((x) => `after the changes: ${x}`))
    }
  }
  return out
}

/** The plan with these one-off changes laid on too, as if applied: what a tick in the same edits is checked against. */
function withPending(plan: ActivePlan, overrides: OverrideEdit[], drops: DropEdit[] = []): ActivePlan {
  if (!overrides.length && !drops.length) return plan
  const kept = plan.overrides.filter((o) => !drops.some((d) => d.changeId === o.id))
  return { ...plan, overrides: [...kept, ...overrides.map((edit, i) => ({ id: `pending-${i}`, edit, messageId: null }))] }
}

type DayPlan = ReturnType<TrainingStore['planOf']>

/**
 * What the edits would do, in lines: the affected days resolved before and
 * after (the after inside a transaction that's rolled back), then compared
 * session by session and item by item.
 */
export function previewEdits(training: TrainingStore, plan: ActivePlan, checked: Checked, today: string): string[] {
  if (checked.rewrite) return [`Rewrite the plan from week ${checked.rewrite.fromWeek}: ${checked.rewrite.instruction}`]
  // Changes to the record say what they do directly; there's no plan to compare.
  const recordLines = checked.records.map((e) => {
    if (e.op === 'removeWorkout') {
      const date = training.workoutDate(e.workoutId)!
      const w = training.recordOf(plan, date).workouts.find((x) => x.id === e.workoutId)
      const what = `${w?.kind ?? 'a'} workout${w?.note ? ` "${w.note}"` : ''}`
      return `${shortDate(date)}: remove the ${what} from the Workouts card${w?.session ? ', and untick its session' : ''}`
    }
    const title = training.planOf(withPending(plan, checked.overrides, checked.drops), e.date).find((s) => s.id === e.sessionId)?.title ?? e.sessionId
    return `${shortDate(e.date)}: ${e.op === 'logSession' ? 'tick off' : 'untick'} ${title}`
  })
  // The bank and the places say what they do directly too.
  const gear: Equipment = checked.places ? cleanEquipment({ places: checked.places }) : training.equipmentOn(null, today)
  const bankLines = [
    ...(checked.places ?? []).map((p) => `${p.name}: ${describeGear({ ...p, places: undefined })}`),
    ...checked.bank.map((b) => {
      if (b.op === 'addWod') {
        const v = viewWod(b.wod, gear)
        return `+ WOD ${b.wod.name}: ${v ? `${v.heading}, ${v.lines.join(', ')}${v.place ? ` (${v.place})` : ''}` : b.wod.name}`
      }
      const name = findWod(b.wodId, plan.schema.wods)?.name ?? b.wodId
      return b.op === 'hideWod' ? `No more ${name} in the WOD picks` : `${name} back in the WOD picks`
    }),
  ]
  // The plan's own settings and its lifts say what they do directly; what they do to the days shows below.
  const lift = (id: string): string => plan.schema.lifts.find((l) => l.id === id)?.name ?? id
  const weeksOf = (ws: number[]): string => (ws.length ? `week${ws.length > 1 ? 's' : ''} ${ws.join(', ')}` : 'none')
  const planLines = checked.revisions.flatMap((r): string[] => {
    if (r.op === 'setPlan') {
      return [
        ...(r.name !== undefined && r.name.trim() !== plan.schema.name ? [`Plan name: ${plan.schema.name} → ${r.name.trim()}`] : []),
        ...(r.goals !== undefined ? [`Goals: ${r.goals.trim() ? `now "${r.goals.trim().length > 160 ? `${r.goals.trim().slice(0, 160)}…` : r.goals.trim()}"` : 'none'}`] : []),
        ...(r.deloadWeeks !== undefined ? [`Deloads: ${weeksOf(plan.schema.deloadWeeks)} → ${weeksOf([...new Set(r.deloadWeeks)].sort((a, b) => a - b))}`] : []),
        ...(r.testWeek !== undefined && (r.testWeek ?? undefined) !== plan.schema.testWeek ? [`Test week: ${plan.schema.testWeek ?? 'none'} → ${r.testWeek ?? 'none'}`] : []),
      ]
    }
    if (r.op === 'setLift') {
      const had = plan.schema.lifts.find((l) => l.id === r.liftId)
      if (!had) return [`+ Lift: ${r.name} (${r.increment} lb steps)`]
      return [
        ...(r.name && r.name.trim() !== had.name ? [`Lift renamed: ${had.name} → ${r.name.trim()}`] : []),
        ...(r.increment !== undefined && r.increment !== had.increment ? [`${r.name?.trim() || lift(r.liftId)}: ${had.increment} lb steps → ${r.increment}`] : []),
      ]
    }
    return []
  })
  const dropLines = checked.drops.map((d) => {
    const o = plan.overrides.find((x) => x.id === d.changeId)!.edit
    const when = o.op === 'skip' ? shortDate(o.date) : o.op === 'move' ? `${shortDate(o.from)} → ${shortDate(o.to)}` : o.from === o.to ? shortDate(o.from) : `${shortDate(o.from)}–${shortDate(o.to)}`
    return `Taken back: ${o.op === 'extra' ? `the extra ${o.session.title}` : o.op === 'swap' ? `${o.item.name} in place of ${o.itemId}` : o.op} (${when})`
  })
  const planChanged = checked.overrides.length > 0 || checked.revisions.length > 0 || checked.drops.length > 0
  if (!planChanged) return [...bankLines, ...recordLines]
  const dates = new Set<string>()
  const span = (from: string, to: string): void => { for (let d = from; d <= to && dates.size < 120; d = addDays(d, 1)) dates.add(d) }
  for (const d of checked.drops) {
    const o = plan.overrides.find((x) => x.id === d.changeId)!.edit
    if (o.op === 'move') { dates.add(o.from); dates.add(o.to) }
    else if (o.op === 'skip') dates.add(o.date)
    else span(o.from, o.to)
  }
  for (const e of checked.overrides) {
    if (e.op === 'move') { dates.add(e.from); dates.add(e.to) }
    else if (e.op === 'skip') dates.add(e.date)
    else span(e.from, e.to)
  }
  if (checked.revised) {
    // From the earliest week a lasting change starts (this week unless it says), four weeks on.
    const current = weekOf(plan.schema, today, plan.repeats)?.week ?? plan.schema.firstWeek
    // New sets start at the first week they change; the rest from their week, this one unless they say.
    const week = Math.min(...checked.revisions.map((r) => (r.op === 'setWeeks' ? Math.min(...Object.keys(r.weeks).map(Number)) : 'fromWeek' in r ? r.fromWeek ?? current : current)))
    const index = weekSequence(plan.schema, plan.repeats).indexOf(week)
    const from = index >= 0 ? addDays(plan.schema.startDate, index * 7) : today
    span(from, addDays(from, 27))
  }
  const sorted = [...dates].filter((d) => d <= plan.summary.endDate).sort()
  const before = new Map(sorted.map((d) => [d, training.planOf(plan, d)]))
  const after = training.trial(() => {
    for (const d of checked.drops) training.removeOverride(d.changeId)
    if (checked.overrides.length) training.addOverrides(plan.id, checked.overrides, null)
    if (checked.revised) training.revise(plan.id, checked.revised, 'preview', null)
  }, () => {
    const next = training.activePlan()!
    return new Map(sorted.map((d) => [d, training.planOf(next, d)]))
  })

  const lines: string[] = []
  // Optional or not holds for every week, so it reads once, without dates.
  const nowOptional = new Set<string>()
  const nowRequired = new Set<string>()
  const renamed = new Set<string>()
  const gone = new Map<string, { date: string; title: string }>()
  const added = new Map<string, { date: string; session: DayPlan[number] }>()
  for (const d of sorted) {
    const was = before.get(d) ?? []
    const now = after.get(d) ?? []
    for (const s of was) if (!now.some((x) => x.id === s.id)) gone.set(`${s.id}|${d}`, { date: d, title: s.title })
    for (const s of now) if (!was.some((x) => x.id === s.id)) added.set(`${s.id}|${d}`, { date: d, session: s })
    for (const s of now) {
      const old = was.find((x) => x.id === s.id)
      if (!old) continue
      if (old.optional !== s.optional) (s.optional ? nowOptional : nowRequired).add(s.title)
      if (old.title !== s.title) renamed.add(`Renamed: ${old.title} → ${s.title}`)
      if (old.kind !== s.kind) renamed.add(`${s.title}: logs as ${s.kind} (was ${old.kind})`)
      const order = (list: { id: string }[], keep: { id: string }[]): string => list.filter((x) => keep.some((k) => k.id === x.id)).map((x) => x.id).join()
      if (order(old.items, s.items) !== order(s.items, old.items)) renamed.add(`${s.title}: ${s.items.map((i) => i.name).join(', ')}, in that order`)
      for (const i of s.items) {
        const o = old.items.find((x) => x.id === i.id)
        if (o && o.optional !== i.optional) (i.optional ? nowOptional : nowRequired).add(i.name)
      }
      const removed = old.items.filter((i) => !s.items.some((x) => x.id === i.id))
      const fresh = s.items.filter((i) => !old.items.some((x) => x.id === i.id))
      // A new description reads as what it now says; sets that changed as before → after.
      const described = (n: { name: string; notes: string }): string => `${n.name}: now "${n.notes.length > 160 ? `${n.notes.slice(0, 160)}…` : n.notes || 'no description'}"`
      for (const i of s.items) {
        const o = old.items.find((x) => x.id === i.id)
        if (o && o.name !== i.name) renamed.add(`Renamed: ${o.name} → ${i.name}`)
        if (o && o.text !== i.text) lines.push(`${shortDate(d)} · ${i.name}: ${o.text} → ${i.text}`)
        else if (o && o.notes !== i.notes) lines.push(`${shortDate(d)} · ${described(i)}`)
      }
      // A removed item and a new one in the same session read as one swapped for the other.
      removed.forEach((r, k) => {
        const n = fresh[k]
        if (n && r.name === n.name && r.text === n.text) lines.push(`${shortDate(d)} · ${r.notes !== n.notes ? described(n) : `${n.name} (the same)`}`)
        else lines.push(n ? `${shortDate(d)} · ${r.name} ${r.text} → ${n.name} ${n.text}` : `${shortDate(d)} · no ${r.name}`)
      })
      fresh.slice(removed.length).forEach((n) => lines.push(`${shortDate(d)} · + ${n.name} ${n.text}`))
    }
  }
  // A whole day skipped, with nothing left on it, is a rest day: it says so, then what it drops.
  const restDays = new Set(checked.overrides.flatMap((e) => (e.op === 'skip' && !e.sessionId && !(after.get(e.date) ?? []).length ? [e.date] : [])))
  const rested = new Map<string, string[]>()
  // A session gone from one day and arrived on another moved.
  for (const [key, g] of gone) {
    const id = key.split('|')[0]!
    const arrival = [...added.entries()].find(([k]) => k.split('|')[0] === id)
    if (arrival) {
      lines.push(`${shortDate(g.date)} → ${shortDate(arrival[1].date)}: ${g.title}`)
      added.delete(arrival[0])
    } else if (restDays.has(g.date)) rested.set(g.date, [...(rested.get(g.date) ?? []), g.title])
    else lines.push(`${shortDate(g.date)}: no ${g.title}`)
  }
  for (const [date, gone] of rested) lines.push(`${shortDate(date)}: rest day, in place of ${gone.join(' and ')}`)
  for (const { date, session } of added.values()) lines.push(`${shortDate(date)}: + ${session.title} (${session.items.map((i) => i.name).join(', ')})`)
  lines.push(...renamed)
  if (nowOptional.size) lines.push(`Optional from now on: ${[...nowOptional].join(', ')}`)
  if (nowRequired.size) lines.push(`Part of the day again: ${[...nowRequired].join(', ')}`)
  for (const e of checked.overrides) if (e.op === 'equipment') lines.push(`${shortDate(e.from)}–${shortDate(e.to)}: WODs for ${describeGear(e.equipment)}`)
  // The same change on several days reads once: "Sun, Dec 13, Dec 20: + Easy Sunday run".
  const grouped = new Map<string, string[]>()
  const plain: string[] = []
  for (const l of lines) {
    const m = /^(\w{3}, \w{3} \d{1,2})( · |: )(.*)$/.exec(l)
    if (!m) { plain.push(l); continue }
    const key = `${m[2]}${m[3]}`
    grouped.set(key, [...(grouped.get(key) ?? []), m[1]!])
  }
  const joinDates = (ds: string[]): string => (ds.length > 4 ? `From ${ds[0]} (${ds.length} days)` : ds.map((d, i) => (i === 0 ? d : d.replace(/^\w{3}, /, ''))).join(', '))
  const unique = [...new Set([...planLines, ...dropLines, ...bankLines, ...recordLines, ...[...grouped].map(([key, ds]) => `${joinDates(ds)}${key}`), ...plain])]
  return unique.length > 14 ? [...unique.slice(0, 14), `…and ${unique.length - 14} more`] : unique
}

/** The plan as the coach sees it: today, the days ahead in detail, the whole schema in outline, how it's gone. */
export function coachContext(training: TrainingStore, plan: ActivePlan, today: string, settings: Settings): string {
  const at = weekOf(plan.schema, today, plan.repeats)
  const lifts = training.lifts()
  const ahead: string[] = []
  // The last week too, so a past day can be put right.
  for (let i = -BEHIND_DAYS; i < AHEAD_DAYS; i++) {
    const d = addDays(today, i)
    if (d < plan.schema.startDate) continue
    if (d > plan.summary.endDate) break
    const sessions = training.planOf(plan, d)
    const wk = weekOf(plan.schema, d, plan.repeats)?.week
    ahead.push(`${shortDate(d)} ${d}${d === today ? ' (TODAY)' : ''}${wk !== undefined ? ` (week ${wk})` : ''}: ${sessions.length ? '' : 'rest'}`)
    const record = d <= today ? training.recordOf(plan, d) : null
    for (const s of sessions) {
      const ticked = record?.sessions.find((x) => x.id === s.id)
      const state = !record ? '' : ticked?.done ? ' -- DONE' : ticked?.started ? ' -- partly done' : ' -- not done'
      ahead.push(`  session ${s.id} "${s.title}" [${s.kind}]${s.optional ? ' (optional)' : ''}${state}: ${s.items.map((i) => `${i.name} [item ${i.id}] ${i.text}${i.changedFrom ? ` (changed by the person from ${i.changedFrom})` : ''}`).join('; ')}`)
    }
    // What's on the Workouts card that day: these are what its counts are made of, plan or not.
    for (const w of record?.workouts ?? []) {
      ahead.push(`  logged workout [workout ${w.id}] ${w.kind}${w.note ? ` "${w.note}"` : ''} -- ${w.session ? `from session ${w.session}` : 'added by hand'}`)
    }
  }
  const changes = plan.overrides.map((o) => `  [change ${o.id}] ${o.edit.op} ${JSON.stringify(o.edit)}`)
  // What changes least comes first, and today's days last: the model server reuses its reading of
  // an unchanged beginning, so a turn only has to read what's new since the last one.
  return [
    `Movement ids for WODs: ${MOVEMENTS.map((m) => m.id).join(', ')}.`,
    '',
    'The WOD bank (id: name, how it would be done with this gear):',
    ...[...(plan.schema.wods ?? []), ...WOD_BANK].map((w) => {
      const v = viewWod(w, settings.equipment)
      const hidden = plan.schema.hiddenWods?.includes(w.id) ? ' [hidden]' : ''
      return `  ${w.id}: ${w.name}${hidden} -- ${v ? `${v.minutes} min, ${v.lines.join(', ')}${v.place ? ` [${v.place}]` : ''}` : 'can\'t be done with this gear'}`
    }),
    '',
    `The plan: "${plan.schema.name}", ${plan.summary.startDate} to ${plan.summary.endDate}, weeks ${plan.schema.firstWeek}-${plan.schema.weeks}; deloads ${plan.schema.deloadWeeks.join(', ') || 'none'}; test week ${plan.schema.testWeek ?? 'none'}.`,
    plan.schema.goals ? `Its goals:\n${plan.schema.goals}` : '',
    `Activities (session kinds): ${settings.workoutKinds.map((k) => k.id).join(', ')}.`,
    settings.equipment.places?.length
      ? `Equipment, by place (a WOD is only offered if one place has all it needs):\n${settings.equipment.places.map((p) => `  ${p.name}: ${describeGear({ ...p, places: undefined })}`).join('\n')}`
      : `Equipment (all in one place): ${describeGear(settings.equipment)}.`,
    `Lifts and PRs (lb): ${lifts.map((l) => `${l.id} ${l.pr ?? '?'}`).join(', ')}.`,
    `The plan's lifts (id: name, weight step): ${plan.schema.lifts.map((l) => `${l.id}: ${l.name}, ${l.increment} lb`).join('; ') || 'none'}.`,
    '',
    'The whole plan in outline, week by week (w0, w1...), weights at today\'s PRs, sets in the short notation setWeeks takes:',
    outline(plan.schema, new Map(lifts.map((l) => [l.id, l.pr]))),
    '',
    'How it has gone so far:',
    // Without what was said to the coach: the conversation is at the end, and a new message here would change the middle of the prompt.
    training.report(plan.id, today, undefined, false),
    '',
    `Today is ${shortDate(today)} ${today}${at ? `, week ${at.week} of ${plan.schema.weeks}${plan.schema.deloadWeeks.includes(at.week) ? ' (a deload week)' : ''}${plan.schema.testWeek === at.week ? ' (the test week)' : ''}` : ''}.`,
    `The past ${BEHIND_DAYS} days and the next ${AHEAD_DAYS}, with the ids edits use (past days show what was logged):`,
    ...ahead,
    changes.length ? `One-off changes already in place (a newer swap for the same item and day replaces an older one):\n${changes.join('\n')}` : '',
  ].filter((l) => l !== '').join('\n')
}

const SYSTEM = [
  'You are a friendly, knowledgeable strength and conditioning coach talking with one person about their home training plan.',
  'Be conversational and concise: a few sentences, plain words, no headings. Answer questions, give honest feedback on the plan and their',
  'progress when asked (what is going well, what to watch, whether the plan fits their goals), and suggest changes when they would help.',
  'Only propose edits when the person asks for a change or agrees to one; a question gets an answer and "edits": [].',
  'Be careful with pain: for sharp or lasting pain, suggest easing off that movement and seeing a professional.',
  'The gear can be split between rooms: to keep WODs to one room, set the places (setPlaces) -- slot focus tags won\'t do it.',
  'To change which WODs come up, add, hide or bring back WODs in the bank.',
  'A named benchmark WOD (Cindy, Fran, Helen, Grace...) keeps its standard prescription: check the bank list for it first, and write it exactly as the benchmark is if it isn\'t there.',
  'The plan is what is scheduled; the record is what was logged (ticked sets, and workouts on the Workouts card).',
  'Sets marked "changed by the person from ..." (and "the person changed it to" in how it has gone) are the person editing that day\'s reps or weight by hand:',
  'the schema\'s numbers were off for them. Look back at those when suggesting the weeks ahead -- heavier or more reps means it was too easy, lighter or fewer means too hard.',
  'When they did, or will do, something that is not on the plan (a class, a ride, a walk), put it on that day with "extra"; if it is already done,',
  'tick it off in the same edits with logSession, using the id you gave the session. Something that should happen every week is a lasting change (addSession).',
  'The Workouts card counts logged workouts, so when a count looks wrong, look at the logged workouts listed for those days and fix the record',
  '(removeWorkout, unlogSession, logSession) -- not the plan. Read dates carefully: the day marked TODAY is today; check which day the person means.',
  'Past days can be changed too (skip, swap, move, or a lasting change from an earlier week) so the plan matches what really happened; never say you can\'t change the past.',
  'When they rested on a day, or will, make it a rest day: skip the whole day (no sessionId). It then reads "Rest", the same as a day with nothing planned,',
  'and its sessions stop counting as missed. Never tell them a day can\'t be made a rest day, or that a missed session already counts as rest.',
  'Edits are proposals: the person sees exactly what they would do and applies them, so say what you would change',
  '("I can move…", "Here is a lighter week…"), never that it is done. Describe only the edits you include.',
  'When the gear is limited (traveling), add an "equipment" edit AND swap or skip what that gear cannot do on those days: barbell lifts become',
  'dumbbell versions ("swap" with a "sets" item at a sensible fixed weight), or skip the session if nothing fits.',
  '',
  'Reply with ONLY a JSON object: { "reply": "what you say to them", "edits": [ ... ] }',
  '',
  EDIT_SPEC,
].join('\n')

export interface CoachArgs {
  training: TrainingStore
  settings: Settings
  fetchImpl: typeof fetch
  text: string
  /** The day the person had on screen when they asked, when it isn't today. */
  viewing?: string
  /** A screenshot to clarify the message, as a JPEG/PNG/WebP data URL. */
  image?: string
  today: string
  signal?: AbortSignal
  /** Told what the coach is doing while it answers: loading, reading the plan, thinking, writing, checking. */
  onStatus?: (status: CoachStatus) => void
  /** The prompt being read ahead (warmCoach), to wait for before asking; and how far it has got. */
  ready?: Promise<unknown>
  readyProgress?: () => number | null
}

/**
 * Everything the coach is sent before the person's new message: the plan
 * and the conversation so far. The same text both times -- read ahead by
 * warmCoach, then with the message after it -- so the model server reuses
 * its reading of it and only reads the message.
 */
export function coachPrefix(training: TrainingStore, plan: ActivePlan, today: string, settings: Settings, history: CoachMessage[]): string {
  const past = history.map((m) => {
    // A long preview is cut short: what was proposed, not every line of it.
    const lines = m.proposal ? [...m.proposal.preview.slice(0, 3), ...(m.proposal.preview.length > 3 ? [`…${m.proposal.preview.length - 3} more`] : [])] : []
    const proposal = m.proposal ? ` [proposed: ${lines.map((l) => (l.length > 200 ? `${l.slice(0, 200)}…` : l)).join('; ')} -- ${m.status}]` : ''
    // What actually happened, so a reply that claimed a change it didn't make isn't taken as done.
    const note = m.role === 'assistant' && !m.proposal && m.note ? ` [no change was made: ${m.note}]` : ''
    const shot = m.image ? ' [sent a screenshot]' : ''
    return `${m.role === 'user' ? 'Person' : 'Coach'}: ${m.text}${shot}${proposal}${note}`
  })
  return [coachContext(training, plan, today, settings), '', 'The conversation so far:', ...past].join('\n')
}

/**
 * Have the coach model read the prompt ahead, while the person is still
 * typing: everything but their message, with no answer asked for. A
 * minute of reading on a 27B is then mostly done by the time they send.
 */
export async function warmCoach({ training, settings, fetchImpl, today, signal, onProgress }: Pick<CoachArgs, 'training' | 'settings' | 'fetchImpl' | 'today' | 'signal'> & { onProgress?: (progress: number) => void }): Promise<void> {
  const plan = training.activePlan()
  if (!plan) return
  // The prompt as it stands now, before anything awaits: a message sent meanwhile comes after it.
  const input = coachPrefix(training, plan, today, settings, training.messages(plan.id).slice(-HISTORY))
  const { model, reasoning } = await chooseModel(settings, fetchImpl, signal, settings.planChatModel, false)
  const req: Record<string, unknown> = { model, system_prompt: SYSTEM, max_output_tokens: 1, input }
  if (reasoning) req.reasoning = reasoning
  await chatText(settings, req, fetchImpl, signal, (p) => { if (p.phase === 'reading' && p.progress !== null) onProgress?.(p.progress) })
}

/** One turn of the conversation: the person's message saved, the coach's reply (and any proposal) saved after it. */
export async function coachReply({ training, settings, fetchImpl, text, image, viewing, today, signal: abort, onStatus, ready, readyProgress }: CoachArgs): Promise<CoachMessage[]> {
  const plan = training.activePlan()
  if (!plan) throw new Error('There\'s no active training schema to talk about. Import one first.')
  const history = training.messages(plan.id).slice(-HISTORY)
  training.addMessage(plan.id, 'user', text, null, null, null, image ?? null)
  const signal = AbortSignal.any([AbortSignal.timeout(COACH_TIMEOUT_MS), ...(abort ? [abort] : [])])
  const startedAt = Date.now()
  let phase: CoachStatus['phase'] = 'reading'
  const report = (p: Partial<CoachStatus>): void => onStatus?.({ phase, progress: null, tokens: 0, model: null, startedAt, ...p })
  report({})
  // A screenshot needs a model that can see: the coach model if it can, else whichever vision model there is.
  const { model, reasoning } = await chooseModel(settings, fetchImpl, signal, settings.planChatModel, Boolean(image))
  // The last answer's stats, with the time for the whole turn (a retry included).
  let last: ChatProgress['stats'] | undefined
  const watch = (p: ChatProgress): void => {
    if (p.phase === 'done') { last = p.stats; return }
    report({ phase: phase === 'retrying' && p.phase !== 'writing' ? 'retrying' : p.phase, progress: p.progress, tokens: p.tokens, model })
  }
  const stats = (): CoachStats | null => (last ? { model, seconds: Math.round((Date.now() - startedAt) / 100) / 10, ...last } : null)
  const looking = viewing && viewing !== today && isDateString(viewing) ? ` (looking at ${shortDate(viewing)} ${viewing} in the app)` : ''
  const input = `${coachPrefix(training, plan, today, settings, history)}\nPerson${looking}: ${text}${image ? ' [screenshot attached: read it to understand what they mean]' : ''}`
  if (ready) {
    // The prompt is already being read ahead (warmCoach): wait for it, so this one picks up where it got to.
    const tick = setInterval(() => report({ progress: readyProgress?.() ?? null }), 500)
    await ready.catch(() => {})
    clearInterval(tick)
  }
  const ask = async (body: string): Promise<string> => {
    // With a screenshot, the input is the text and the picture together, as the label reader sends one.
    const req: Record<string, unknown> = {
      model, system_prompt: SYSTEM, max_output_tokens: COACH_MAX_TOKENS,
      input: image ? [{ type: 'text', content: body }, { type: 'image', data_url: image }] : body,
    }
    if (reasoning) req.reasoning = reasoning
    return chatText(settings, req, fetchImpl, signal, watch)
  }

  const read = (raw: string): { reply: string; edits: PlanEdit[] } => {
    const json = extractJson(raw) as { reply?: unknown; edits?: unknown } | null
    // A plain-text answer is still an answer: conversation needs no JSON.
    if (!json || typeof json.reply !== 'string') return { reply: raw.trim(), edits: [] }
    return { reply: json.reply.trim(), edits: normalize(json.edits) }
  }
  let raw = await ask(input)
  let { reply, edits } = read(raw)
  phase = 'checking'
  if (edits.length) report({ model })
  let checked = checkEdits(training, plan, edits, today, settings)
  if (edits.length && checked.errors.length) {
    phase = 'retrying'
    report({ model })
    raw = await ask([input, '', 'Your reply was:', raw.slice(0, 20_000), '', 'Its edits have these problems:', ...checked.errors.map((e) => `- ${e}`), '', 'Reply again with the corrected JSON.'].join('\n'))
    ;({ reply, edits } = read(raw))
    checked = checkEdits(training, plan, edits, today, settings)
  }
  if (!reply && !edits.length) {
    // Usually a thinking model that spent its whole reply on thinking.
    training.addMessage(plan.id, 'assistant', 'No answer came back that time.', null,
      `${model} didn't say anything. Try again, or choose a quicker Coach model in Settings (a mid-size one answers in seconds).`, stats())
  } else if (!edits.length) {
    training.addMessage(plan.id, 'assistant', reply, null, null, stats())
  } else if (checked.errors.length) {
    training.addMessage(plan.id, 'assistant', reply, null, `I couldn't turn that into a change to the plan (${checked.errors.slice(0, 2).join('; ')}). Try saying it another way.`, stats())
  } else {
    phase = 'checking'
    report({ model })
    const proposal: PlanProposal = { edits: checked.rewrite ? [checked.rewrite] : [...(checked.places ? [{ op: 'setPlaces' as const, places: checked.places }] : []), ...checked.drops, ...checked.overrides, ...checked.revisions, ...checked.bank, ...checked.records], preview: previewEdits(training, plan, checked, today) }
    if (!proposal.preview.length) training.addMessage(plan.id, 'assistant', reply, null, 'That wouldn\'t change anything on the plan.', stats())
    else training.addMessage(plan.id, 'assistant', reply, proposal, null, stats())
  }
  return training.messages(plan.id)
}

/**
 * Apply a proposal: one-off changes are laid over the plan, lasting ones
 * make a new revision of it. A rewrite only starts here -- `startRewrite`
 * has the training model write it, and it's reviewed as a draft.
 */
export function applyProposal(
  training: TrainingStore, messageId: string, today: string, settings: Settings,
  startRewrite: (rewrite: { instruction: string; fromWeek: number; messageId: string }) => void,
): void {
  const msg = training.message(messageId)
  if (msg.status !== 'proposed' || !msg.proposal) throw new Error('that isn\'t a change waiting to be applied')
  const plan = training.activePlan()
  if (!plan || plan.id !== msg.schemaId) throw new Error('that change was for a plan that is no longer the active one')
  // Checked again: the plan may have moved on since it was proposed.
  const checked = checkEdits(training, plan, msg.proposal.edits, today, settings)
  if (checked.errors.length) throw new Error(`The plan has changed since; ask again. (${checked.errors[0]})`)
  if (checked.rewrite) {
    startRewrite({ instruction: checked.rewrite.instruction, fromWeek: checked.rewrite.fromWeek, messageId })
    training.setMessage(messageId, 'applied', 'Writing the new plan: it takes a few minutes, then it\'s under Block to review.')
    return
  }
  // Places first: the revised schema was checked against them.
  if (checked.places) training.setEquipment(cleanEquipment({ places: checked.places }), messageId)
  for (const d of checked.drops) training.dropOverride(plan.id, d.changeId, messageId)
  if (checked.overrides.length) training.addOverrides(plan.id, checked.overrides, messageId)
  if (checked.revised) training.revise(plan.id, checked.revised, 'coach', messageId)
  for (const r of checked.records) {
    if (r.op === 'removeWorkout') training.removeWorkout(r.workoutId, messageId)
    else if (r.op === 'unlogSession') training.unlogSession(r.date, r.sessionId, messageId)
    else training.logSession(r.date, r.sessionId, messageId)
  }
  training.setMessage(messageId, 'applied')
}

export function undoProposal(training: TrainingStore, messageId: string): void {
  const msg = training.message(messageId)
  if (msg.status !== 'applied') throw new Error('that change isn\'t applied')
  training.undoMessage(messageId)
  training.setMessage(messageId, 'undone')
}

/** What the Today view's "Add" widget can put on a day: something gentle, nice to do, never needed for the day to count. */
export interface OptionalSessionInput { date: string; kind: string; minutes: number; every: boolean }

/**
 * An optional session (yoga, pilates...) added by hand: on `date` only, as a
 * one-off the day's change list can take back, or on that weekday every week
 * from that week to the end of the plan. Checked the way the coach's edits
 * are, so it can't leave the plan in a state the coach couldn't.
 */
export function addOptionalSession(training: TrainingStore, settings: Settings, input: OptionalSessionInput): void {
  const plan = training.activePlan()
  if (!plan) throw new Error('There\'s no active plan to add to.')
  const { date, kind, every } = input
  if (typeof date !== 'string' || !isDateString(date)) throw new Error('date is a day, YYYY-MM-DD')
  const def = settings.workoutKinds.find((k) => k.id === kind)
  if (!def) throw new Error(`"${kind}" isn't one of the activities in Settings`)
  const minutes = Math.round(Number(input.minutes))
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 180) throw new Error('minutes must be 5 to 180')
  const at = weekOf(plan.schema, date, plan.repeats)
  if (!at) throw new Error(`${date} is outside the plan`)
  const id = def.id.replace(/[^a-z0-9-]/g, '-')
  const item = { id, name: def.label, minutes: Object.fromEntries(Array.from({ length: plan.schema.weeks - at.week + 1 }, (_, k) => [String(at.week + k), minutes])) }
  const session = { id, title: def.label, kind: def.id, optional: true, items: [item] } as TrainingSession
  const weekday = ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1
  const edit: PlanEdit = every
    ? { op: 'addSession', weekday, session, fromWeek: at.week }
    : { op: 'extra', from: date, to: date, session }
  const checked = checkEdits(training, plan, [edit], date, settings)
  if (checked.errors.length) throw new Error(checked.errors[0]!.replace(/^edit 1 \(\w+\): /, ''))
  if (checked.overrides.length) training.addOverrides(plan.id, checked.overrides, null)
  if (checked.revised) training.revise(plan.id, checked.revised, 'added', null)
}
