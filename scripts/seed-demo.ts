import fs from 'node:fs'
import path from 'node:path'
import { Store } from '../server/store.ts'
import { fingerprint } from '../server/notes.ts'
import { energyFingerprint, rangesFrom } from '../server/energy.ts'
import { checkEdits, previewEdits } from '../server/training-chat.ts'
import { addDays, localDate, mondayOf } from '../src/lib/nutrition.ts'
import { DEFAULT_WORKOUT_KINDS } from '../src/types.ts'
import type { CoachStats, Meal, Nutrients, PlanEdit, TrainingSchema } from '../src/types.ts'

/**
 * Fills the development database (.data-dev, the one `npm run dev` uses)
 * with demo data, from the 1st of last month to today, so the app can be screenshotted with something
 * on screen (a full month for the Month view, whatever the date): meals with their macros, water, workouts and some saved foods, and a training plan with its logged sets and a
 * conversation with the coach. Run with `npm run seed:demo`; it starts from an empty database every time. Nothing here is
 * anyone's real log, plan or PRs.
 */

const dir = path.resolve(process.cwd(), '.data-dev')
fs.rmSync(dir, { recursive: true, force: true })
const store = new Store({ dir })

const today = localDate()
const day = (back: number): string => addDays(today, -back)
const n = (calories: number, protein: number, fat: number, carbs: number, fiber: number): Nutrients => ({ calories, protein, fat, carbs, fiber })

// Per 100 g, roughly as the USDA has them.
const FOODS: Record<string, { per100g: Nutrients; brand?: string }> = {
  'Greek yogurt, plain': { per100g: n(59, 10, 0.4, 3.6, 0) },
  'Blueberries': { per100g: n(57, 0.7, 0.3, 14.5, 2.4) },
  'Granola': { per100g: n(471, 10, 20, 64, 7), brand: 'Simply Nature' },
  'Rolled oats': { per100g: n(379, 13, 7, 67, 10) },
  'Banana': { per100g: n(89, 1.1, 0.3, 23, 2.6) },
  'Eggs, scrambled': { per100g: n(149, 10, 11, 1.6, 0) },
  'Sourdough toast': { per100g: n(270, 9, 1.5, 53, 2.5) },
  'Chicken breast, grilled': { per100g: n(165, 31, 3.6, 0, 0) },
  'Brown rice, cooked': { per100g: n(123, 2.7, 1, 26, 1.6) },
  'Black beans': { per100g: n(132, 8.9, 0.5, 24, 8.7) },
  'Salmon, baked': { per100g: n(206, 22, 12, 0, 0) },
  'Broccoli, steamed': { per100g: n(35, 2.4, 0.4, 7.2, 3.3) },
  'Sweet potato, roasted': { per100g: n(90, 2, 0.1, 21, 3.3) },
  'Lentil soup': { per100g: n(56, 3.5, 1, 8.5, 2.5) },
  'Apple': { per100g: n(52, 0.3, 0.2, 14, 2.4) },
  'Almonds': { per100g: n(579, 21, 50, 22, 12.5) },
  'Cottage cheese': { per100g: n(98, 11, 4.3, 3.4, 0) },
  'Tofu stir-fry': { per100g: n(110, 9, 6, 6, 2) },
  'Turkey sandwich': { per100g: n(210, 14, 6, 25, 2) },
  'Dark chocolate': { per100g: n(598, 7.8, 43, 46, 11) },
}

const log = (date: string, meal: Meal, name: string, grams: number): void => {
  const f = FOODS[name]!
  store.addEntry({ date, meal, name, brand: f.brand, grams, per100g: f.per100g, source: 'custom' })
}

// A week of meals, today first. Today has a full log; the others vary.
const MENUS: [string, Meal, number][][] = [
  [['Greek yogurt, plain', 'breakfast', 170], ['Blueberries', 'breakfast', 100], ['Granola', 'breakfast', 40], ['Chicken breast, grilled', 'lunch', 150], ['Brown rice, cooked', 'lunch', 180], ['Black beans', 'lunch', 90], ['Salmon, baked', 'dinner', 150], ['Sweet potato, roasted', 'dinner', 200], ['Broccoli, steamed', 'dinner', 120], ['Apple', 'snack', 180], ['Almonds', 'snack', 28]],
  [['Rolled oats', 'breakfast', 60], ['Banana', 'breakfast', 118], ['Turkey sandwich', 'lunch', 230], ['Tofu stir-fry', 'dinner', 350], ['Dark chocolate', 'snack', 20]],
  [['Eggs, scrambled', 'breakfast', 150], ['Sourdough toast', 'breakfast', 60], ['Lentil soup', 'lunch', 400], ['Chicken breast, grilled', 'dinner', 160], ['Broccoli, steamed', 'dinner', 150], ['Cottage cheese', 'snack', 150]],
  [['Greek yogurt, plain', 'breakfast', 200], ['Granola', 'breakfast', 45], ['Turkey sandwich', 'lunch', 230], ['Apple', 'lunch', 180], ['Salmon, baked', 'dinner', 140], ['Brown rice, cooked', 'dinner', 160], ['Almonds', 'snack', 30]],
  [['Rolled oats', 'breakfast', 60], ['Blueberries', 'breakfast', 80], ['Tofu stir-fry', 'lunch', 300], ['Chicken breast, grilled', 'dinner', 150], ['Sweet potato, roasted', 'dinner', 180], ['Dark chocolate', 'snack', 25]],
  [['Eggs, scrambled', 'breakfast', 120], ['Banana', 'breakfast', 118], ['Lentil soup', 'lunch', 350], ['Sourdough toast', 'lunch', 50], ['Salmon, baked', 'dinner', 150], ['Broccoli, steamed', 'dinner', 120], ['Cottage cheese', 'snack', 120]],
  [['Greek yogurt, plain', 'breakfast', 170], ['Granola', 'breakfast', 40], ['Chicken breast, grilled', 'lunch', 140], ['Black beans', 'lunch', 100], ['Tofu stir-fry', 'dinner', 320], ['Apple', 'snack', 160]],
]
// Back to the 1st of last month, so the Month view has a full month to show on any date.
const thisMonth = `${today.slice(0, 7)}-01`
const lastMonthEnd = addDays(thisMonth, -1)
const lastMonth = `${lastMonthEnd.slice(0, 7)}-01`
const SPAN = Math.round((Date.parse(today) - Date.parse(lastMonth)) / 86_400_000) + 1
// Two holidays and a day nobody logged, in last month, clear of the two weeks the Week view shows.
const HOLIDAYS = [addDays(lastMonth, 11), addDays(lastMonth, 12)]
const UNLOGGED = addDays(lastMonth, 8)
// Today's menu is written out in full; the other menus are lighter sketches, so their portions are scaled up. Past two
// weeks back the scale drifts from day to day, so a month isn't the same week over and over.
const DRIFT = [1, 0.88, 1.1, 0.95, 1.2, 0.84, 1.05, 0.92, 1.14]
const scale = (back: number): number => 1.5 * (back < 14 ? 1 : DRIFT[back % DRIFT.length]!)
for (let back = 0; back < SPAN; back++) {
  if (day(back) === UNLOGGED) continue
  for (const [name, meal, grams] of MENUS[back % MENUS.length]!) log(day(back), meal, name, back === 0 ? grams : Math.round(grams * (back < 14 && back % 7 === 0 ? 1 : scale(back))))
}
for (const date of HOLIDAYS) store.setHoliday(date, true)

// Water, in 16 oz glasses and 32 oz bottles.
const WATER = [[32, 32, 16], [32, 32, 32], [32, 32, 16], [32, 32, 32], [32, 32, 32], [32, 32], [32, 32, 32]]
for (let back = 0; back < SPAN; back++) for (const ounces of WATER[back % WATER.length]!) store.addWater(day(back), ounces)

// A training plan, made up for the demo: eight weeks, now in its third, with the sets done so far logged
// (logging a session's sets is what fills its workout dot).
const monday = mondayOf(today)
const start = addDays(monday, -14)
const minutes = (list: number[]): Record<string, number> => Object.fromEntries(list.map((m, i) => [String(i + 1), m]))
const PLAN: TrainingSchema = {
  schemaVersion: 1, name: 'Spring strength block', startDate: start, firstWeek: 1, weeks: 8, deloadWeeks: [4], testWeek: 8,
  goals: 'Eight weeks toward new squat, press and deadlift PRs, a first strict pull-up, and an easy 5K.',
  lifts: [{ id: 'squat', name: 'Back squat', increment: 5 }, { id: 'press', name: 'Strict press', increment: 2.5 }, { id: 'deadlift', name: 'Deadlift', increment: 5 }, { id: 'clean', name: 'Power clean', increment: 2.5 }],
  days: [
    { weekday: 1, sessions: [
      { id: 'legs', title: 'Legs: squat + lunges', kind: 'weightlifting', items: [
        { id: 'back-squat', name: 'Back squat', lift: 'squat', notes: 'Rest 2-3 min between sets. Pins just below the bottom.',
          progression: { phases: [{ weeks: [1, 3], sets: 5, reps: 5, startPct: 0.7, stepPct: 0.025 }, { weeks: [5, 7], sets: 5, reps: 3, startPct: 0.8, stepPct: 0.025 }], deload: { sets: 3, reps: 5, pct: 0.6 }, test: 'ladder' } },
        { id: 'reverse-lunge', name: 'Reverse lunge', sets: { sets: [{ reps: 10, weight: 25 }, { reps: 10, weight: 25 }, { reps: 10, weight: 25 }], note: 'Per leg, a dumbbell in each hand' } },
      ] },
      { id: 'yoga-mon', title: 'Yoga', kind: 'yoga', optional: true, items: [{ id: 'yoga-hips', name: 'Yoga: hips & hamstrings', check: true }] },
    ] },
    { weekday: 2, sessions: [
      { id: 'pullups', title: 'Pull-ups', kind: 'wod', items: [
        { id: 'banded-pullups', name: 'Banded pull-ups', sets: { sets: [{ reps: 8 }, { reps: 8 }, { reps: 8 }] } },
        { id: 'negatives', name: 'Negative pull-ups', sets: { sets: [{ reps: 3 }, { reps: 3 }, { reps: 3 }], note: 'Lower in 5 s' } },
        { id: 'dead-hang', name: 'Dead hang', sets: { sets: [{ seconds: 40 }, { seconds: 40 }] } },
      ] },
      { id: 'ride-tue', title: 'Zone 2 ride', kind: 'cycling', items: [{ id: 'zone2-tue', name: 'Zone 2 ride', minutes: minutes([40, 45, 50, 35, 50, 55, 60, 40]) }] },
    ] },
    { weekday: 3, sessions: [
      { id: 'press-day', title: 'Strict press', kind: 'weightlifting', items: [
        { id: 'strict-press', name: 'Strict press', lift: 'press', progression: { phases: [{ weeks: [1, 3], sets: 5, reps: 5, startPct: 0.65, stepPct: 0.035 }, { weeks: [5, 7], sets: 5, reps: 3, startPct: 0.75, stepPct: 0.035 }], deload: { sets: 3, reps: 5, pct: 0.6 }, test: 'ladder' } },
      ] },
      { id: 'wod-wed', title: 'WOD', kind: 'wod', items: [{ id: 'wod-wed-slot', name: 'Short WOD', wod: { maxMinutes: 15, focus: ['upper', 'bike'] } }] },
    ] },
    { weekday: 4, sessions: [
      { id: 'run-thu', title: 'Easy run', kind: 'run', items: [{ id: 'easy-run', name: 'Easy run', minutes: minutes([20, 22, 25, 20, 25, 28, 30, 20]) }] },
      { id: 'pilates-thu', title: 'Pilates', kind: 'pilates', optional: true, items: [{ id: 'pilates-core', name: 'Pilates core', check: true }] },
    ] },
    { weekday: 5, sessions: [
      { id: 'pull-day', title: 'Deadlift + cleans', kind: 'weightlifting', items: [
        { id: 'power-clean', name: 'Power clean', lift: 'clean', progression: { phases: [{ weeks: [1, 3], sets: 5, reps: 3, startPct: 0.7, stepPct: 0.03 }, { weeks: [5, 7], sets: 5, reps: 2, startPct: 0.8, stepPct: 0.03 }], deload: { sets: 3, reps: 3, pct: 0.6 }, test: 'single' } },
        { id: 'deadlift', name: 'Deadlift', lift: 'deadlift', progression: { phases: [{ weeks: [1, 3], sets: 4, reps: 5, startPct: 0.7, stepPct: 0.025 }, { weeks: [5, 7], sets: 4, reps: 3, startPct: 0.8, stepPct: 0.025 }], deload: { sets: 3, reps: 5, pct: 0.6 }, test: 'ladder' } },
      ] },
    ] },
    { weekday: 6, sessions: [{ id: 'wod-sat', title: 'WOD', kind: 'wod', items: [{ id: 'wod-sat-slot', name: 'Saturday WOD', wod: { maxMinutes: 25, minMinutes: 8 } }] }] },
    { weekday: 7, sessions: [{ id: 'ride-sun', title: 'Long easy ride', kind: 'cycling', optional: true, items: [{ id: 'long-ride', name: 'Long easy ride', minutes: minutes([60, 70, 75, 45, 80, 85, 90, 45]) }] }] },
  ],
}
store.setSettings({
  // Split between two rooms, so WODs show where they're done.
  equipment: { gear: [], dumbbells: [], kettlebells: [], places: [
    { name: 'Living room', gear: ['dumbbells', 'ab-mat', 'bike'], dumbbells: [15, 20, 25, 35], kettlebells: [] },
    { name: 'Garage', gear: ['barbell', 'plates', 'rack', 'pullup-bar', 'bands', 'rings', 'jump-rope'], dumbbells: [], kettlebells: [] },
  ] },
  workoutKinds: DEFAULT_WORKOUT_KINDS,
})
store.training.save(PLAN)
for (const [lift, pr] of [['squat', 155], ['press', 70], ['deadlift', 205], ['clean', 95]] as const) store.training.setPr(lift, { pr, date: addDays(start, -10) })
store.setGoals({ bmr: 1450, workoutPlan: { weightlifting: 3, wod: 3, run: 1, cycling: 2, yoga: 1, pilates: 1 } })

// Every planned set done on the days so far (a few skipped, as they are), and today's session started.
for (let d = start; d <= today; d = addDays(d, 1)) {
  const offset = Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000)
  if (offset === 4 || offset === 9) continue // a missed day or two
  for (const session of store.training.day(d).sessions) {
    if (session.optional && offset % 3 !== 0) continue
    for (const item of session.items) {
      if (item.type === 'sets') {
        for (const s of item.sets!) {
          if (d === today && s.index > 1) break
          store.training.logSet({ date: d, itemId: item.id, setIndex: s.index, reps: s.reps === 'max' ? 8 : s.reps, weight: s.weight, seconds: s.seconds })
        }
      } else if (d !== today) {
        if (item.type === 'wod' && item.wod!.picks[0]) store.training.setWod({ date: d, itemId: item.id, wodId: item.wod!.picks[0].id })
        store.training.logSet({ date: d, itemId: item.id, setIndex: 0 })
      }
    }
    if (d === today) break
  }
}
// Meditation, most days.
for (let back = 0; back < SPAN; back++) {
  if (back % 7 !== 2 && back % 7 !== 5) store.addMeditation({ date: day(back), minutes: back === 0 ? 10 : 15 })
}

// A conversation with the coach: a question answered, and a change proposed for this week, worked out as the app would.
const plan = store.training.activePlan()!
const stats = (seconds: number, out: number): CoachStats => ({ model: 'qwen/qwen3.8-27b', seconds, inputTokens: 6240, outputTokens: out, reasoningTokens: 0, tokensPerSecond: 24.6, firstTokenSeconds: 2.1 })
store.training.addMessage(plan.id, 'user', 'How is my training going?')
store.training.addMessage(plan.id, 'assistant', 'Really well. You have hit every planned squat and press set for two weeks, and your Saturday WODs have been consistent. Next week is the deload, so expect the weights to drop on purpose; that is what sets up the heavier triples after it.', null, null, stats(9.4, 74))
const friday = addDays(monday, 4)
const saturday = addDays(monday, 5)
store.training.addMessage(plan.id, 'user', "I'm away Saturday. Can I do the WOD on Friday instead, and go a bit lighter on deadlifts that day?")
const edits: PlanEdit[] = [{ op: 'move', sessionId: 'wod-sat', from: saturday, to: friday }, { op: 'load', from: friday, to: friday, factor: 0.9, lifts: ['deadlift'] }]
const checked = checkEdits(store.training, plan, edits, today, store.getSettings())
if (checked.errors.length) throw new Error(checked.errors.join('; '))
store.training.addMessage(plan.id, 'assistant', 'Here is a Friday that fits both: the WOD moves to after your pulls, and deadlifts drop 10% so the WOD stays honest.', { edits, preview: previewEdits(store.training, plan, checked, today) }, null, stats(14.8, 118))
for (const [back, miles] of [[0, 1.4], [1, 2.1], [2, 1.2], [3, 1.8], [5, 2.4], [6, 1.5], [7, 1.6], [8, 2.0], [10, 1.3], [11, 1.9], [13, 2.2]] as const) store.addDogWalk({ date: day(back), miles })
for (let back = 14; back < SPAN; back++) if (back % 5 !== 0) store.addDogWalk({ date: day(back), miles: 1.2 + (back % 4) * 0.3 })
store.addAlcohol(day(2), 'wine')
store.addAlcohol(day(5), 'beer')

// A few foods saved for one-tap logging.
for (const name of ['Rolled oats', 'Greek yogurt, plain', 'Chicken breast, grilled', 'Almonds']) {
  const f = FOODS[name]!
  try { store.saveFood({ id: `demo-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name, brand: f.brand, source: 'custom', per100g: f.per100g }) } catch (e) { console.warn(`food not saved: ${(e as Error).message}`) }
}

store.setSettings({ lmStudioUrl: 'http://127.0.0.1:1234', researchModel: 'qwen/qwen3.8-27b' })

// Notes a small model would write on the week before this one, this week so far, last month and this one; saved against the
// data as it stands, so the app shows them instead of asking a model that is not running.
const note = (start: string, end: string, text: string): void => store.saveNotes(start, end, fingerprint(store.getRange(start, end)), text, 'qwen/qwen3.5-9b')
note(addDays(monday, -7), addDays(monday, -1), 'A steady week, logged every day. Calories moved with the training, as they should, and most days landed in or near the fat-loss ranges.\n\nWater is the one to watch: the days with only two bottles are the ones that fell behind. The dog walks and the yoga kept the rest days from being sedentary.')
note(monday, addDays(monday, 6), 'A good week so far, with something logged every day. Keep the second bottle of water earlier in the afternoon.')
note(lastMonth, lastMonthEnd, 'A full month, with two holidays left out and one day missed. Calories moved around from day to day, and the average is what counts.\n\nProtein came easily on the days with fish or chicken at dinner; the oatmeal days are the ones to add to.')
note(thisMonth, addDays(addDays(thisMonth, 31).slice(0, 7) + '-01', -1), 'The month is under way, and every day so far is logged. Carry on as you are.')
// Calorie ranges the coach's model would work out for each week of both months from the plan, saved the same way
// (the weeks still ahead too: the month view asks for every week it shows).
for (let week = mondayOf(lastMonth); week <= addDays(`${today.slice(0, 7)}-01`, 30); week = addDays(week, 7)) {
  store.saveEnergy(energyFingerprint(store.energyWeek(week)), {
    ...rangesFrom(2150, 1450), tdee: 2150,
    note: 'Three lifting days and two WODs carry most of the burn; the yoga and pilates add little. Eat toward the top of a range on the heavy days.',
    model: 'qwen/qwen3.8-27b', at: Date.now(),
  })
}
console.log(`seeded ${dir} for ${lastMonth} to ${today}`)
