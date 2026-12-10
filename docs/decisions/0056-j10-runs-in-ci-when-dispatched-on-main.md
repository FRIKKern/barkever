# 0056 J10 runs in CI when dispatched on main

Recorded 2026-12-10 on the lead's brief. Not an owner signature. Supersedes "j10 stays on the Mac" in [0040](0040-github-checks-every-push.md); follows [0050](0050-ci-e2e-runs-from-main-in-its-environment.md).

```
workflow_dispatch on main ─► j10.yml j10      no push, pull request or schedule
  environment  e2e: deploys from main only, no admin bypass
  token        contents: read
  name         j10-<utc stamp>-<run id><attempt>
  guard        production refused, as in ci e2e
  run          pnpm j10, J10_MINUTES 60, step 75 min, job 110 min
  report       J10 summary lines, pass/fail, errors ─► artifact j10-<stamp>-…
  drop         if: always(): the run's dataset, 4 min
```

**Why.** Criterion 15 needs a J10 run anyone can read. The Mac run leaves no trail.

**Own workflow.** An hour of edits on the shared server is not an every-push check, and ci.yml's job list is pinned by `promote.test.mjs`.

**Report, not log.** The repo is public and artifacts are not masked, so only `J10 …` summary lines, the count and `Error:` lines leave the runner. The full log stays in the masked job log.

**Pinned.** `workflow-keys.test.mjs` holds the trigger, gate, environment, permissions and step order.

**Not verified.** No live run yet.
