# 0053 macOS tests run on the Studio when asked

Recorded 2026-12-10 on the lead's brief. Not an owner signature. Amends the runner column of [0040](0040-github-checks-every-push.md).

```
                                  USE_STUDIO_RUNNER   runs on
test-scripts, test-mac
  pull request from a fork        any                 macos-latest
  pull request from this repo     true                self-hosted, studio-bv
  push, schedule, dispatch        true                self-hosted, studio-bv
  anything                        not true            macos-latest
every other job, sign, release    any                 hosted, unchanged
```

**Why.** On 2026-12-10, hosted macOS queued for over an hour on GitHub's side and blocked every land. The repo is public, so minutes are free: this is capacity, not cost.

**What moves.** Only `test-scripts` and `test-mac`, the two jobs that need macOS and hold no secrets. The runner is `studio-bv-u1` on the Mac Studio, labelled `self-hosted, macOS, ARM64, studio-bv`.

**Guards.** The workflow sends a pull request to the Studio only when its head repo is this repo, so a fork's code never runs on it. Barkever is public, so that check is required. The runner adds a second guard: its job-started hook refuses any fork pull request before checkout, and its job-completed hook wipes the workspace. Neither job reads a secret.

**Pinned.** `scripts/promote.test.mjs` holds both `runs-on` to this exact expression, so dropping the fork guard turns it red. It is the only event read in ci.yml, and treats a dispatch as a push.

**Stays hosted.** `release.yml` signs and publishes on hosted runners in the `release` environment. Its secrets never reach the Studio.

**Switch back.** Set the repo variable `USE_STUDIO_RUNNER` to `false`, or delete it. The next run goes back to `macos-latest`.
