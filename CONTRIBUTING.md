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

## Land it

```sh
node scripts/worktree.mjs <name>
node scripts/land.mjs <name> --reviewed <sha>
```

A land ends on `staging`. GitHub checks it there, and `main` follows once the checks are green. When they fail, `main` stays and an issue titled `staging is red at <sha>` links the run.

## Issues and milestones

Work is tracked in Barkpark, not here. GitHub's milestones and criterion issues are a one-way mirror, so a change made on them is overwritten. Stamp the criterion on the Barkpark task. The next land redraws, or the lead runs `npm run roadmap:publish`. See [decision 0037](docs/decisions/0037-github-milestones-mirror-barkpark.md).

Something wrong? `bp task create`, or open a report from the [new issue page](https://github.com/FRIKKern/barkever/issues/new/choose).
