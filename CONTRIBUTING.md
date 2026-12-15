# Contributing

```
bp task next ─► worktree ─► one journey per branch ─► npm run check ─► review by someone else
     ▲                                                                        │
     └── close with evidence ◄── bot moves main ◄── land.mjs: push staging ◄──┘
```

The full rules are in [AGENTS.md](AGENTS.md).

## Test it

```sh
npm run check     # repo guard: doc sizes, pictures, deps, secrets, Barkpark boundary
pnpm -r test      # unit tests, chaos bot included
pnpm e2e          # Barkever build in Chrome
pnpm j10          # multi-device sync in Chrome
pnpm e2e:mac      # the Mac app
npm run prepush   # guard, tests, e2e + a secret scan; no longer part of a land
```

### E2E credentials

| Path | Credential | Scope |
|---|---|---|
| Browser sign-in | `BARKEVER_E2E_EMAIL` and `BARKEVER_E2E_PASSWORD` | Synthetic account seated only in `barkever-test` |
| Seed, probes and cleanup | `BARKEVER_E2E_BARKPARK_TOKEN` | A synthetic user's token, admin of `barkever-test` only: seeding writes schemas, cleanup deletes datasets |

Set `BARKPARK_URL` and the three E2E variables in `app/.env.local` or the runner environment. The suites select `barkever-test/default` and a synthetic dataset. Leave `BARKPARK_WORKSPACE`, `BARKPARK_PROJECT` and `BARKPARK_DATASET` unset in the shell to let the suites choose them. For dev, set `BARKPARK_DATASET` in `app/.env.local` to choose a dataset in `barkever/default`.

P3f's "prefs as the signed-in user" test needs the fixture token to belong to another user than `BARKEVER_E2E_EMAIL`, since Barkpark keeps prefs per user. In CI they are one user, because a second synthetic user needs an email confirmation or operator shell. There P3f skips and says why. The property stays covered by the unit test `prefs read and write with the signed-in session token, never the fixture or env token` (`app/src/server/prefs-identity.test.ts`). On a Mac whose fixture token is another user's, P3f runs in full.

Barkpark must return HTTP 403 or 404 to a header-only query on `barkever/production` for both credentials; guerrilla answers a non-member with 404. Anything else stops the run. The harness checks the fixture token before seeding. Barkever checks the session token from the real sign-in form before setting a cookie.

In CI the three values are secrets of the GitHub Environment `e2e`, never repository secrets. That environment deploys from `main` only, so the `e2e` job runs on a push to `main`, the nightly schedule and a dispatch on `main`; pull requests show it skipped. Each run checks both credentials first, uses its own `e2e-<stamp>-<run id><attempt>` dataset and deletes it afterwards, even when it fails. See [decision 0050](docs/decisions/0050-ci-e2e-runs-from-main-in-its-environment.md).

### See screens without Barkpark

The visual-test Mac (the Air) has no E2E credentials. To screenshot the note list, the editor, Trash, tags or a conflict there, run the app against a local stand-in Barkpark. It needs no `.env.local` and no token:

```sh
cd app && npm run dev:standin      # or from the root: pnpm dev:standin
# stand-in Barkpark  http://127.0.0.1:18300  (dataset standin: 7 notebooks, 50 notes)
# app                http://localhost:18310
```

- **What it is.** `app/scripts/standin.ts` holds `fixtures/notes.ndjson` in memory, with 7 notebooks and 50 notes. Three of the notes are in Trash, many have tags, and `fx-note-02` carries a conflict copy. It also seeds shortcuts and recents. Each document is a `barkpark()` from `app/src/chaos/server.ts`, so it has revisions, `412` on a stale `ifRevisionID` and a listen stream. A restart resets everything.
- **Ports.** The stand-in takes the first free port from 18300 and the app the first free port from 18310. Both stay above 18000, so they never use 8792 or 8793. `BARKEVER_STANDIN_PORT` and `BARKEVER_STANDIN_APP_PORT` move them. The app's own origin also gives it its own IndexedDB, so no real replica leaks into a screenshot.
- **Editor.** The editor script and styles are public files. The stand-in fetches them once from `guerrilla.barkpark.cloud`, without credentials, as `pnpm j10` does. Set `BARKEVER_STANDIN_EDITOR=off` to skip them, and the editor then shows the state it shows when it fails to load.
- **Headless.** `npm run standin` starts the stand-in alone and prints a per-run token you can use with `curl`.
- **Dev only.** The stand-in starts only with `BARKEVER_STANDIN=1`, which only the npm scripts set. It refuses `NODE_ENV=production`, Vercel and E2E. `app/src/server/config.ts` refuses the `standin` dataset without the flag, the flag without the dataset, and any `BARKPARK_URL` that isn't loopback. The stand-in has no sign-in route, and the shared token works only under `vite dev`, so a built app can't use it. `app/scripts/standin.test.ts` tests all of this.

**Force a failure** while the app runs:

| What | How |
|---|---|
| Barkpark refuses the next save | `curl -sX POST localhost:18300/__standin/fail -d '{"op":"mutate","status":507}'` |
| Slow saves (for "Saving…") | `-d '{"op":"mutate","delayMs":8000,"times":0}'` |
| Barkpark down for list reads | `-d '{"op":"query","status":503,"times":0}'`; `op` can also be `listen`, `prefs` or `canvas` |
| Back to normal | `curl -sX DELETE localhost:18300/__standin/fail` |
| Another device edits a note | `curl -sX POST localhost:18300/__standin/edit -d '{"id":"fx-note-00","set":{"title":"Changed elsewhere"}}'` |
| The disk is full (IndexedDB `QuotaExceededError`) | load `app/scripts/standin-quota.js`, then call `standinQuota()` |

`times` is how many requests fail (default 1; 0 means until you send `DELETE`). `standin-quota.js` makes IndexedDB `put` and `add` throw `QuotaExceededError`. Load it with Playwright, or paste it into the DevTools console:

```js
await page.addInitScript({path: 'app/scripts/standin-quota.js'})
await page.goto('http://localhost:18310/')   // wait until the note list shows, so sync has written
await page.evaluate(() => standinQuota())     // every write refuses; standinQuota(['notes', 'outbox']) narrows it
```

- **#157 (New note / Today):** arm the quota, press N or T, and screenshot the "Couldn't make a new note on this device" notice. Then run `standinQuota(false)` and click Try again.
- **#162 (Trash):** open Trash, arm the quota, press Restore or Delete forever, and screenshot the failure line. Then run `standinQuota(false)` and click Try again.

## README artwork

| Change | Command |
|---|---|
| Edit the walk on Skye in [the hero generator](scripts/generate-hero.mjs) or [its drawing code](scripts/hero/) | `npm run hero` |
| Check README links, anchors, pictures and generated files offline | `npm run check:readme` |

The [roadmap](docs/ROADMAP.md) redraws both milestone strips from the same Barkpark tasks.

The old [light](docs/img/hero-light.webp) and [dark](docs/img/hero-dark.webp) screenshots are tracked image fixtures for [the repository checks](scripts/check-repo.test.mjs).

## Land it

```sh
node scripts/worktree.mjs <name>
node scripts/land.mjs <name> --reviewed <sha>
```

A land ends on `staging`. GitHub checks it there, and `main` follows once the checks are green. When they fail, `main` stays and an issue titled `staging is red at <sha>` links the run.

## Issues and milestones

Work is tracked in Barkpark, not here. GitHub's milestones and criterion issues are a one-way mirror, so a change made on them is overwritten. Stamp the criterion on the Barkpark task. The next land redraws, or the lead runs `npm run roadmap:publish`. See [decision 0037](docs/decisions/0037-github-milestones-mirror-barkpark.md).

Something wrong? `bp task create`, or open a report from the [new issue page](https://github.com/FRIKKern/barkever/issues/new/choose).
