# 0060 CI e2e on this repo's pull requests, in the e2e-pr environment

**Decided 2026-12-12 by the Executive, with conditions.** It widens [0050](0050-ci-e2e-runs-from-main-in-its-environment.md); Pelle has it as FYI. Until `vars.E2E_ON_PRS` is `true`, CI behaves exactly as 0050 says.

```
pull request from this repo, vars.E2E_ON_PRS == 'true'
  touches anything but docs/, spikes/, reference/, *.md, mac/ outside mac/src/ai/
    └─► e2e-gate ─► e2e   environment e2e-pr, concurrency e2e-pr-<number>
  docs, Markdown or mac-only            "e2e skipped" in the summary
pull request from a fork, or the variable unset   "e2e skipped", no secrets
main: push, 02:17 UTC nightly, dispatch          as in 0050: environment e2e, e2e-main
```

**Why.** Pull requests waited for a manual e2e run on the Air. The suite already runs on hosted `ubuntu-latest` in about 20 to 26 minutes, so it can run there before the merge, not only after it.

**What it widens.** Code from a pull request in this repo runs with the three e2e credentials. They belong to a synthetic user who is admin of `barkever-test` only, and the production guard runs first. Forks never reach them: the gate needs the head repo to be this repo, and GitHub gives fork pull requests no environment secrets.

**Switch.** `vars.E2E_ON_PRS` turns the pull request path on and off without a workflow change. Rollback is setting it to `false`.

**Conditions.**
1. Fork pull requests never reach e2e: the gate needs `github.event.pull_request.head.repo.full_name == github.repository`, and `pull_request_target` is never used (tested in `scripts/workflow-keys.test.mjs`).
2. `e2e-pr` holds its own, new test credentials, never copies of the `e2e` (main) secrets, so each can be rotated and revoked on its own. They get the least rights in `barkever-test` that the suite needs; where that has to be admin, the reason is written here.
   `e2e-pr` uses a new synthetic user with one seat, admin in `barkever-test` only, and a token with `read,write` bound to `barkever-test`, with no flat `admin`, `ops` or `public-read`. It points at the same Barkpark instance as main. Admin is needed because each run deletes its own dataset (`DELETE …/datasets/:dataset` sits behind scoped admin). The seat reaches no other workspace and no instance-wide admin routes.
3. e2e on a pull request is informative, not a required check, until main has been green on 8 of 10 runs after the flaky-spec fixes.
4. Order: merge this change (variable off), create `e2e-pr` and its credentials, set `E2E_ON_PRS=true`, try one pull request.
5. After a day: Air hours saved, e2e minutes and wait per pull request.

**Kept.** `e2e` itself, its main-only branch policy, j10 and mac-bridge are unchanged. Every run still names its own dataset and deletes it whatever happens.
