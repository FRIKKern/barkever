# 0058 test-mac never runs on the Studio

Recorded 2026-12-11 on the lead's brief, from the owner's rule that screenshot, browser, Playwright, simulator and window tests never run on the Mac Studio. Not an owner signature. Supersedes the `test-mac` row of [0053](0053-macos-tests-run-on-the-studio-when-asked.md).

```
                                  USE_STUDIO_RUNNER   runs on
test-mac
  anything                        any                 macos-latest
test-scripts                                          as in 0053, unchanged
every other job, sign, release    any                 hosted, unchanged
```

**Why.** `mac/scripts/native-update.test.mjs` builds and launches real Electron apps, so `test-mac` opens windows. The owner's rule keeps every window test off the Studio, by agents and CI runners alike. The repo is public, so hosted minutes are free.

**What moves.** Only `test-mac`, back to `macos-latest` for every event. Its name stays, so staging's required check still matches.

**Kept.** `test-scripts` keeps the 0053 pick and its fork guard. No job a pull request reaches reads a secret.

**Pinned.** `scripts/promote.test.mjs` holds `test-mac`'s `runs-on` to `macos-latest`, so routing it back through `USE_STUDIO_RUNNER` turns it red.
