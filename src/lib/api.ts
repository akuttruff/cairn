import type {
  DayCopy, DayView, Entry, Food, Goals, LabelReading, Meal, RecipeReading, MealPreset, MealPresetItem, NewEntry, Nutrients, PublicSettings, RangeNotes, RangeView, Serving,
  AlcoholKind, AlcoholLog, AppIcon, ChartKey, CoachMessage, CoachStatus, Drink, Equipment, GenerateStatus, Lift, ProgressSeries, SchemaOverview, SchemaSummary, TrainingDay, WaterLog, LmModelOption, MeditationLog, DogWalkLog, WorkoutKindDef, WorkoutPlan,
} from '../types.ts'
import { noReply, reachFetch } from './reach.ts'

/** An online lookup in progress or finished; see server/research.ts. */
export interface ResearchJob {
  id: string
  query: string
  status: 'running' | 'done' | 'error'
  step: string
  startedAt: number
  result?: { query: string; foods: Food[]; note?: string; model: string; seconds: number }
  error?: string
}

export interface SearchResult {
  usda: Food[]
  off: Food[]
  errors: { source: 'usda' | 'off'; message: string }[]
  brand?: string
  barcode?: boolean
}

export class ApiError extends Error {
  /** The HTTP status the server answered with; none when it never answered. */
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  // A read that gets no reply at all is given a few seconds and tried again
  // (see lib/reach.ts). That happens for a moment while the server restarts,
  // on a phone whose tunnel is still waking up, and in Firefox, whose Local
  // Network Access check can fail the first request to a Tailscale address.
  let res: Response
  try {
    res = await reachFetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (err) {
    // Cancelled by the caller (a search overtaken by more typing): not a failure.
    if (signal?.aborted || !noReply(err)) throw err
    // Out of tries: say which request, so a repeat can be traced.
    throw new ApiError(`Couldn't reach Cairn (${method} ${path.split('?')[0]}). Check the connection and try again.`)
  }
  const data = await res.json().catch(() => ({})) as { error?: string }
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status)
  return data as T
}

export const api = {
  day: (date: string) => request<DayView>('GET', `/api/day/${date}`),
  range: (start: string, end: string) => request<RangeView>('GET', `/api/range?start=${start}&end=${end}`),
  /** Have the model work out calorie ranges for the range's weeks that lack them; the range comes back with them in. */
  /** Calorie ranges for the weeks from start to end that lack them; with redo, worked out again for every one. */
  writeEnergy: (start: string, end: string, redo = false) => request<RangeView>('POST', '/api/energy', redo ? { start, end, redo } : { start, end }),
  /** Mark a day as a holiday (its food kept out of week and month numbers), or not. */
  setHoliday: (date: string, holiday: boolean) =>
    request<{ date: string; holiday: boolean }>('PUT', `/api/holiday/${encodeURIComponent(date)}`, { holiday }),
  /** Log everything from the day before onto this day too (food, water, drinks, meditation, dog walks); with a meal, just that meal's food. */
  copyFromYesterday: (date: string, meal?: Meal) =>
    request<DayCopy>('POST', `/api/day/${encodeURIComponent(date)}/copy-from-yesterday`, meal ? { meal } : {}),
  addEntry: (entry: NewEntry) => request<Entry>('POST', '/api/entries', entry),
  updateEntry: (id: string, patch: {
    grams?: number; quantity?: number; meal?: Meal; name?: string; nutrients?: Nutrients; perUnit?: Nutrients
  }) =>
    request<Entry>('PATCH', `/api/entries/${encodeURIComponent(id)}`, patch),
  deleteEntry: (id: string) => request<{ ok: true }>('DELETE', `/api/entries/${encodeURIComponent(id)}`),
  foods: () => request<{ saved: Food[]; recent: Food[] }>('GET', '/api/foods'),
  saveFood: (food: Food) => request<Food>('POST', '/api/foods', food),
  deleteFood: (id: string) => request<{ ok: true }>('DELETE', `/api/foods/${encodeURIComponent(id)}`),
  search: (q: string, signal?: AbortSignal) => request<SearchResult>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, signal),
  portions: (fdcId: string) => request<Serving[]>('GET', `/api/portions/${encodeURIComponent(fdcId)}`),
  // "targets", not "goals": privacy blockers (Firefox's, uBlock's lists) block URLs with "goals" in them,
  // since analytics tools use the word. /api/goals still answers for anything else.
  goals: () => request<Goals>('GET', '/api/targets'),
  setGoals: (goals: Partial<Goals>) => request<Goals>('PUT', '/api/targets', goals),
  addWater: (date: string, ounces: number, drink: Drink = 'water') => request<WaterLog>('POST', '/api/water', { date, ounces, drink }),
  deleteWater: (id: string) => request<{ ok: true }>('DELETE', `/api/water/${encodeURIComponent(id)}`),
  addAlcohol: (date: string, kind: AlcoholKind) => request<AlcoholLog>('POST', '/api/alcohol', { date, kind }),
  deleteAlcohol: (id: string) => request<{ ok: true }>('DELETE', `/api/alcohol/${encodeURIComponent(id)}`),
  /** Give one week (by its Sunday) its own plan, or put it back on the default. */
  setWeekPlan: (weekStart: string, plan: WorkoutPlan) =>
    request<{ weekStart: string; plan: WorkoutPlan; custom: boolean }>('PUT', `/api/workout-plan/${encodeURIComponent(weekStart)}`, { plan }),
  clearWeekPlan: (weekStart: string) =>
    request<{ weekStart: string; plan: WorkoutPlan; custom: boolean }>('DELETE', `/api/workout-plan/${encodeURIComponent(weekStart)}`),
  addMeditation: (m: { date: string; minutes: number; note?: string }) => request<MeditationLog>('POST', '/api/meditation', m),
  deleteMeditation: (id: string) => request<{ ok: true }>('DELETE', `/api/meditation/${encodeURIComponent(id)}`),
  addDogWalk: (w: { date: string; miles?: number }) => request<DogWalkLog>('POST', '/api/dog-walks', w),
  deleteDogWalk: (id: string) => request<{ ok: true }>('DELETE', `/api/dog-walks/${encodeURIComponent(id)}`),
  settings: () => request<PublicSettings>('GET', '/api/settings'),
  setSettings: (s: { usdaApiKey?: string; lmStudioUrl?: string; lmStudioToken?: string; researchModel?: string; notesModel?: string; labelModel?: string; preferredModel?: string; autoLookup?: boolean; appIcon?: AppIcon; charts?: ChartKey[]; workoutKinds?: WorkoutKindDef[]; trainingModel?: string; planChatModel?: string; equipment?: Equipment }) =>
    request<PublicSettings>('PUT', '/api/settings', s),
  /** The Train tab: what the active schema has on a date, with what's been logged. `shuffle` offers other WODs. */
  training: (date: string, shuffle = 0) => request<TrainingDay>('GET', `/api/training?date=${date}${shuffle ? `&shuffle=${shuffle}` : ''}`),
  /** Tick a set done with what was lifted, or untick it (`done: false`). `newPr` when it beat the lift's PR. */
  logSet: (s: { date: string; itemId: string; setIndex: number; reps?: number | null; weight?: number | null; seconds?: number | null; done: boolean; change?: boolean }) =>
    request<{ day: TrainingDay; newPr: { lift: string; name: string; weight: number } | null }>('PUT', '/api/training/sets', s),
  setWod: (date: string, itemId: string, wodId: string | null) => request<TrainingDay>('PUT', '/api/training/wod', { date, itemId, wodId }),
  repeatWeek: (date: string) => request<TrainingDay>('POST', '/api/training/repeat-week', { date }),
  setPr: (lift: string, pr: number, date?: string) => request<Lift>('PUT', `/api/training/lifts/${encodeURIComponent(lift)}`, { pr, date }),
  trainingProgress: () => request<ProgressSeries>('GET', '/api/training/progress'),
  schemas: () => request<{ schemas: SchemaSummary[] }>('GET', '/api/training/schemas'),
  schema: (id: string) => request<SchemaOverview>('GET', `/api/training/schemas/${encodeURIComponent(id)}`),
  activateSchema: (id: string) => request<SchemaSummary>('POST', `/api/training/schemas/${encodeURIComponent(id)}/activate`),
  deleteSchema: (id: string) => request<{ ok: true }>('DELETE', `/api/training/schemas/${encodeURIComponent(id)}`),
  /** Start writing the next schema with the local model; poll generation() for the draft. */
  generateSchema: (note?: string) => request<GenerateStatus>('POST', '/api/training/generate', note ? { note } : {}),
  generation: () => request<GenerateStatus>('GET', '/api/training/generate'),
  /** The coach: the conversation about the active plan, and its proposed changes. */
  coach: () => request<{ messages: CoachMessage[]; busy: boolean; status: CoachStatus | null }>('GET', '/api/training/chat'),
  /** Say something to the coach. It answers in the background: poll coach() for what it's doing, and the reply. */
  askCoach: (message: string, today: string, image?: string, viewing?: string) =>
    request<{ messages: CoachMessage[]; busy: boolean; status: CoachStatus | null }>('POST', '/api/training/chat', { message, today, ...(image ? { image } : {}), ...(viewing && viewing !== today ? { viewing } : {}) }),
  /** The coach is open: have its model read the prompt ahead while a message is typed. */
  warmCoach: (today: string) => request<{ warming: boolean }>('POST', '/api/training/chat/warm', { today }),
  coachAction: (id: string, action: 'apply' | 'decline' | 'undo', today: string) =>
    request<{ messages: CoachMessage[]; day: TrainingDay }>('POST', `/api/training/chat/${encodeURIComponent(id)}/${action}`, { today }),
  clearCoach: () => request<{ messages: CoachMessage[] }>('DELETE', '/api/training/chat'),
  /** Take back one of the coach's one-off changes. */
  addOptionalSession: (date: string, kind: string, minutes: number, every: boolean) =>
    request<TrainingDay>('POST', '/api/training/sessions', { date, kind, minutes, every }),
  removeAdjustment: (id: string) => request<{ ok: true }>('DELETE', `/api/training/overrides/${encodeURIComponent(id)}`),
  /** Read a photographed nutrition label (a JPEG/PNG/WebP data URL) into the Manual tab's fields. Seconds, once the model is loaded. */
  readLabel: (image: string) => request<{ reading: LabelReading }>('POST', '/api/label', { image }),
  /** A recipe photo, read into ingredients with weights and USDA matches, for the Recipe tab to check. */
  readRecipe: (image: string) => request<{ reading: RecipeReading }>('POST', '/api/recipe', { image }),
  /** LLMs LM Studio has downloaded, for the model picker. `error` says why the list is empty. */
  lmModels: () => request<{ models: LmModelOption[]; error: string | null }>('GET', '/api/lm-models'),
  /** `refresh` skips the cached answer and runs a fresh lookup. */
  startResearch: (q: string, refresh = false) =>
    request<ResearchJob>('POST', '/api/research', refresh ? { q, refresh: true } : { q }),
  research: (id: string) => request<ResearchJob>('GET', `/api/research/${encodeURIComponent(id)}`),
  cancelResearch: (id: string) => request<{ cancelled: boolean }>('DELETE', `/api/research/${encodeURIComponent(id)}`),
  /** Notes on a week or month, if written; `stale` when the numbers moved since. */
  notes: (start: string, end: string) => request<{ notes: RangeNotes | null }>('GET', `/api/notes?start=${start}&end=${end}`),
  /** Write (or rewrite) the notes now; a few seconds on a small model. */
  writeNotes: (start: string, end: string) => request<{ notes: RangeNotes | null }>('POST', '/api/notes', { start, end }),
  meals: () => request<MealPreset[]>('GET', '/api/meals'),
  /** Create with no id; save an edit with the id of the meal it replaces. */
  saveMeal: (meal: { id?: string; name: string; items: MealPresetItem[] }) =>
    request<MealPreset>('POST', '/api/meals', meal),
  deleteMeal: (id: string) => request<{ ok: true }>('DELETE', `/api/meals/${encodeURIComponent(id)}`),
  /** Logs every food in the meal to one date and meal-of-day, in one action. */
  applyMeal: (id: string, date: string, meal: Meal) =>
    request<Entry[]>('POST', `/api/meals/${encodeURIComponent(id)}/apply`, { date, meal }),
}
