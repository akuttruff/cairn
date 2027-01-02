# <img src="public/icons/ring-180.png" width="32" alt=""> Cairn

Cairn is a nutrition log and training planner with a built-in coach, and it runs on your own computer. **Habits** tracks what you eat and drink against your goals. **Train** follows a multi-week training plan set by set, and a local model coaches you through chat. You open it in a browser or add it to your phone's home screen, and everything you log is kept in one SQLite file.

There are no accounts and no cloud service. The models run through [LM Studio](https://lmstudio.ai) on your computer. Food searches go to the USDA and Open Food Facts, and online lookups search the web.

## What it looks like

<img src="docs/screenshots/demo-desktop.gif" alt="Cairn in use on a desktop" />

<p>On a desktop: a food is searched for, picked, and logged, the day takes it in, then the week and the month. Then Train: today's sessions, a set ticked off and its rest counting down, and the coach.</p>

<p align="center"><img src="docs/screenshots/demo-phone.gif" width="300" alt="Cairn in use on a phone" /></p>

<p align="center">The same flow on a phone.</p>

<table>
  <tr>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/day-phone.png" width="200" alt="The day view" /><br /><b>Day</b><br /><sub>Calories and macros against your goals</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/meals-phone.png" width="200" alt="The meals of a day" /><br /><b>Meals</b><br /><sub>Every food with its macros; tap to edit</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/add-phone.png" width="200" alt="The Add sheet" /><br /><b>Add</b><br /><sub>Saved foods, a database search, a recipe, or type it in</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/week-phone.png" width="200" alt="The week view" /><br /><b>Week</b><br /><sub>Each day against its own goal, with notes</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/month-phone.png" width="200" alt="The month view" /><br /><b>Month</b><br /><sub>Every day against its goal, and days per calorie range</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/settings-phone.png" width="200" alt="Goals" /><br /><b>Goals</b><br /><sub>Daily minimums and a BMR</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/train-phone.png" width="200" alt="Today's training sessions set by set, with a rest timer counting down after a set" /><br /><b>Train</b><br /><sub>Today's sessions set by set, weights from your PRs, and a rest timer between sets</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/train-week-phone.png" width="200" alt="The week's training plan" /><br /><b>Week</b><br /><sub>The week's plan, and what got done</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/coach-phone.png" width="200" alt="The coach chat with a proposed change" /><br /><b>Coach</b><br /><sub>Ask, get feedback, or change the plan</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/library-phone.png" width="200" alt="The Library's WODs, each with the room it's done in" /><br /><b>Library</b><br /><sub>Every WOD as you'd do it, by room</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/movements-phone.png" width="200" alt="A movement in the Library, with how it's done" /><br /><b>Movements</b><br /><sub>How each one is done, and what stands in</sub></td>
    <td align="center" valign="top" width="33%"><img src="docs/screenshots/recipe-phone.png" width="200" alt="A recipe read from a photo, each ingredient with its match and weight" /><br /><b>Recipe</b><br /><sub>A photo read into ingredients to check</sub></td>
  </tr>
</table>

## Features

- Log meals, water, tea, alcohol, workouts, meditation, and dog walks, and see them by day, week, and month.
- [Find a food](#finding-a-food) by searching, by scanning a nutrition label, or by having a model look it up online.
- [Turn a photo of a recipe](#recipes) into a list of ingredients with their nutrition.
- See your calories against [ranges](#calorie-ranges) that follow from your training plan.
- Follow a [training plan](#training-plans) set by set, with weights worked out from your PRs and a rest timer between sets.
- Pick from about 100 [WODs](#wods-and-the-library), adapted to the equipment you have.
- Talk to a [coach](#the-coach) that answers questions and proposes changes to your plan.

You check what a model reads or suggests before it's logged or changes your plan. The exceptions are weekly and monthly notes and calorie ranges, which a model writes directly. They don't change anything you've logged.

## Requirements

Cairn needs Node.js 24 or newer, because the log is stored with `node:sqlite`. Check yours with `node --version`. That's enough to log everything by hand and follow a training plan. The rest depends on what you want to use.

| For | You need |
|---|---|
| Food search | Internet access. A free [USDA API key](https://fdc.nal.usda.gov/api-key-signup) is optional, but the built-in `DEMO_KEY` is rate limited |
| Scanning labels and recipes | LM Studio with a model that can see images |
| Online lookups | LM Studio with a chat model that calls tools well, and [minimal-mcp-deep-research](https://github.com/akuttruff/minimal-mcp-deep-research) |
| Weekly and monthly notes | LM Studio with any chat model. A small one is enough |
| The coach and calorie ranges | LM Studio with a mid-size chat model. A 27B answers in under a minute. To send the coach screenshots, it also needs to see images |
| Writing the next training block | LM Studio with a capable chat model. A large one plans better, and takes a few minutes |
| Opening it on your phone | [Tailscale](https://tailscale.com) on both devices |

The model features need LM Studio 0.4 or newer, because Cairn uses its `/api/v1/chat` endpoint. That endpoint carries tool calls, images, and streamed replies in one request. Another model server works if it implements that same API, but one that offers only the OpenAI chat API does not.

## Setup

### 1. Install and run Cairn

```bash
git clone https://github.com/akuttruff/cairn.git
cd cairn
npm install
npm run build
npm run preview
```

Cairn runs at `http://127.0.0.1:8210/` for as long as that last command does, and keeps your data in `.data/`. You can start logging by hand right away.

### 2. Connect LM Studio

1. Download the models you want from the **Discover** tab. For labels and recipes, pick one with a vision badge. I test online lookups with `qwen/qwen3.8-27b`, and a small model such as `qwen/qwen3.5-9b` is enough for notes.
2. Start the server from the **Developer** tab. It listens on `http://127.0.0.1:1234`, which is Cairn's default.
3. If you want online lookups, turn on **Require Authentication** and create a token under **Manage Tokens**. LM Studio requires this for MCP tools. Paste the token into Cairn's Settings, where it's kept on the server and never sent to the browser.
4. In Cairn's Settings, pick a model for each feature:

| Setting | What it's for |
|---|---|
| Model | Online lookups |
| Notes model | Weekly and monthly notes |
| Label model | Scanning labels and recipes |
| Coach model | The coach and calorie ranges |
| Training model | Writing training plans |

The notes, coach, and training models use the lookup model when they're left blank. For the coach, pick a model whose thinking can be turned off, since it needs less time for each reply.

Settings also shows which models are in memory and how much they take, with buttons to load and eject them. It warns you before loading more than your computer can spare.

### 3. Add online lookups

Follow the [minimal-mcp-deep-research](https://github.com/akuttruff/minimal-mcp-deep-research) README to build it and add it to `~/.lmstudio/mcp.json` under the name `deep-research`. It needs a [Brave Search API](https://brave.com/search/api/) or [Tavily](https://tavily.com) key in its `env`. Then turn on **Allow calling servers from mcp.json** in LM Studio's Developer settings.

### 4. Import a training plan

Plans are written in a documented JSON format that [Training schemas](docs/training-schema.md) explains. To load one, run:

```bash
npm run import:schema -- plan.json
```

### 5. Open it on your phone

Cairn has no login, so it answers only on the computer it runs on. To reach it from your phone, put it behind Tailscale Serve. On a Mac, that command is:

```bash
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=443 http://127.0.0.1:8210
```

Open the `.ts.net` address that it prints, and add it to your home screen. Anyone on your tailnet can open that address too, and can see and change your log.

## Habits

Cairn opens on Habits, and the tabs along the bottom switch between it and Train. They share one date, so switching keeps the same day in view.

### Meals and goals

Each entry logs calories, protein, carbs, fat, and fiber. You set daily minimums for protein, fat, and fiber. Carbs are counted without a goal, and calories are read against [ranges](#calorie-ranges) instead. Anything you've typed or confirmed is kept in **My foods** for one-tap logging, and a saved meal logs several foods at once. **Copy from yesterday** logs a whole day or one meal again, and you can undo it.

Water and tea count toward one daily goal, and alcohol is tracked against a weekly cap. Workouts, meditation, and dog walks each have their own tracker with a weekly summary.

If you mark a day as a holiday, its food still shows on that day, but weekly and monthly averages and goals leave it out. Water, meditation, and dog walks don't count it as missed.

Notes are two or three short paragraphs about a week or a month, which a model writes from your own numbers and goals.

### Finding a food

- **Search** looks in the USDA FoodData Central and Open Food Facts databases.
- **Label scanning** reads a photo or screenshot of a nutrition label, which you can upload, paste, or drop anywhere on the page. A local vision model fills in the name, brand, serving, and macros for you to check. The food is saved to My foods unless you untick that.
- **Online lookup** has a local model read the restaurant's or brand's own page. By default, it starts once you pause while typing a search, and keeps your model busy for a minute or two. To start lookups with a button instead, turn off **Look up online automatically** in Settings.

### Recipes

A recipe can come from a photo of a cookbook page, a recipe card, or a screenshot. The vision model lists the ingredients and estimates a weight for each, and Cairn matches each one in the USDA database. You check every line, fix any match or weight that's wrong, and say how many servings it makes. Then you can save it to My foods or log a serving.

### Calorie ranges

If you enter your BMR in Settings, the coach's model reads each week's training plan and estimates your average daily burn from it. Cairn asks twice and averages the answers, because a single one can run high or low. Three daily ranges follow from that estimate:

| Range | Calories per day |
|---|---|
| Maintenance | Within 150 of your burn |
| Slow fat loss | 150–500 under it |
| Fast fat loss | 500–750 under it, stopping at your BMR where it can |

When your burn is within about 600 calories of your BMR, the fast range can fall below your BMR, because Cairn keeps it at least 100 calories wide.

The Day view shows where today's calories land. The Week and Month charts draw the ranges behind each day, say which one your average day falls in, and show the model's reasoning. Month also counts how many days landed in each range. No day is ever called a miss on calories.

Weeks with the same plan share an answer. If you change the plan or your BMR, a week is worked out again the next time you look at it. The ranges are a model's estimates, not medical advice.

## Train

### Training plans

Each session is laid out set by set, with weights worked out from your PRs and rounded to each lift's plates. Tap a set to tick it off at the planned numbers, or note what you actually lifted. When you set a new PR, every weight in the plan follows. Charts show your top sets, estimated maxes, and baselines such as dead hang time.

Deload weeks, test weeks, a PR-attempt ladder, and "repeat this week" are built in. You can add an optional yoga or pilates session to one day, or to that weekday every week, from the bottom of Today.

When a block ends, a local model can write the next one from how this one went, set by set. You review it before you follow it.

### The rest timer

Ticking a set today starts a timer in a bar above the tabs. It pips for the last three seconds and ends with a loud chime, turning a podcast down for a moment so you can hear it. It keeps the screen on in the meantime, and locking your phone or switching apps doesn't throw it off.

You can add or take away 15 seconds. Cairn remembers the length for each movement, so heavy squats can rest longer than curls.

### WODs and the Library

Cairn has a bank of about 100 workouts, and offers three at a time to fit the day's slot and your equipment. A barbell becomes dumbbells, a jump rope becomes bike calories, and dumbbell weights match the pairs you own. If your gear is split between rooms, each WOD is kept to one room, and its card says which.

The Library lists every WOD as you'd do it with your gear, which you can filter by room, along with how to do each movement. You can also tap a movement in a WOD to read about it.

### The coach

You can ask the coach how your training is going, or what it thinks of the plan. You can also ask it to change the plan, for example to:

- move, skip, or reorder a session, or make any day a rest day
- go lighter for a sore joint, or travel with less gear
- change the deload week, the test week, or how long a ride runs
- rename a session or an exercise, make one optional, or add a lift to track
- add a class that isn't on the plan, and tick it off if you've done it
- correct a past day, such as unticking something logged by mistake
- rewrite the rest of the plan, or take back an earlier change

You can send a screenshot to show what you mean. Every change comes back as a card that spells out exactly what it would do. Nothing changes until you apply it, and you can undo anything you've applied.

## How it works

```
your phone or desktop browser
        │  on this computer, or https through Tailscale Serve
        ▼
Cairn ── one Node process on one computer ── .data/macros.sqlite
        │
        ├──▶ LM Studio, on the same computer   (labels, recipes, lookups, notes, calorie ranges, the coach, plans)
        └──▶ USDA and Open Food Facts          (food search, over the internet)
```

Cairn is one Node process that serves the app and keeps your log in a single SQLite file. Your browser talks only to Cairn, and Cairn talks to LM Studio, so your LM Studio token never reaches the browser.

The app is served from the browser's cache on every launch, so it opens at once on your phone even before its network is up. It says so if the server can't be reached.

### Online services and their terms

Food search uses the [USDA FoodData Central API](https://fdc.nal.usda.gov/api-guide) with your key (or `DEMO_KEY`) and the [Open Food Facts API](https://openfoodfacts.github.io/openfoodfacts-server/api/). Each request carries a User-Agent that names Cairn and how to reach its owner, as Open Food Facts asks. If you run your own copy, change `USER_AGENT` in `server/foods.ts` to your own contact.

Online lookups go through minimal-mcp-deep-research, which searches only through official APIs and reads a page only where the site's `robots.txt` allows.

## Development

```bash
npm run dev          # dev server on 127.0.0.1:8200, with its own database in .data-dev/
npm test             # run the test suite
npm run check        # typecheck, lint, and test
npm run seed:demo    # fill the dev database with demo data since the 1st of last month and a made-up plan
npm run screenshots  # regenerate docs/screenshots/ from the dev server
```

To load a training plan into the dev database, add `--dir .data-dev` to the import command.

`npm run deploy` is specific to my Mac. It rebuilds Cairn, then restarts a launchd job named `com.amie.cairn` that runs `vite preview` on :8210. That job isn't part of this repo. To keep Cairn running on your own Mac, create a launchd job that runs `npm run preview` from this folder with `KeepAlive` on.

The screenshots use demo data, including a made-up plan. To regenerate them, run `npm run seed:demo`, start the dev server, and then run `npm run screenshots` in another terminal. It needs Google Chrome.

### Stack and layout

Cairn is built with TypeScript, React 19, and Vite, with the API as a Vite plugin so that one process serves both. Tests run with Vitest, and linting uses Oxlint.

```
server/   api.ts (routes), store.ts (SQLite), foods.ts (USDA + Open Food Facts),
          label.ts (vision model), research.ts (online lookup), notes.ts,
          store/training.ts (plans, sets, PRs, the coach's changes),
          training-chat.ts (the coach), training-gen.ts (writing plans)
src/      App.tsx, components/ (trackers, sheets, the Add flow in add/, Train in train/),
          lib/ (lib/training/: the schema, resolving weeks, the WOD bank)
public/   sw.js, the app shell cache
scripts/  deploy.sh, seed-demo.ts, screenshots.mjs, import-schema.ts
docs/     training-schema.md, screenshots/ for this README
```
