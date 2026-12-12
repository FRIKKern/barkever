# 0060 CI e2e on this repo's pull requests, in the e2e-pr environment

**Decided 2026-12-12 by the Executive, with conditions.** Widens [0050](0050-ci-e2e-runs-from-main-in-its-environment.md); Pelle has it as FYI. While `vars.E2E_ON_PRS` is not `true`, CI is exactly 0050.

```
pull request from this repo, vars.E2E_ON_PRS == 'true'
  touches anything but docs/, spikes/, reference/, *.md, mac/ outside mac/src/ai/
    └─► e2e-gate ─► e2e   environment e2e-pr, concurrency e2e-pr-<number>
  docs, Markdown or mac-only            "e2e skipped" in the summary
pull request from a fork, or the variable unset   "e2e skipped", no secrets
main: push, 02:17 UTC nightly, dispatch          as in 0050: environment e2e, e2e-main
```

**Why.** Pull requests waited for a manual e2e run on the Air; the suite already runs on hosted `ubuntu-latest` in 20–26 minutes.

**Conditions.**
1. Forks never reach e2e: the gate needs `head.repo.full_name == github.repository`; no `pull_request_target` (tested in `scripts/workflow-keys.test.mjs`).
2. `e2e-pr` has its own new credentials, never copies of main's: a synthetic user with one seat, admin in `barkever-test` only, and a `read,write` token bound to it. Admin is needed because each run deletes its own dataset.
3. Informative, not required, until main is green on 8 of 10 runs after the flaky-spec fixes.
4. Order: merge (variable off), create `e2e-pr` and credentials, set the variable, try one pull request. Rollback: set it to `false`.
5. After a day: Air hours saved, e2e minutes and wait per pull request.

**Kept.** `e2e`, its main-only policy, j10 and mac-bridge are unchanged; every run deletes its own dataset.
