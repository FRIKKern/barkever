# 0057 release-gate always runs

Recorded 2026-12-11 on the lead's brief, from the Executive's always-run gate pattern (barkbot's `gate-fast`). Not an owner signature. Changes the pull request trigger of `release.yml`.

```
pull request ─► changes        ubuntu   git diff --no-renames base..head
                 │ watched?    .github/workflows/release.yml, mac/entitlements*.plist,
                 │             mac/scripts/{build,release-gate,release-source,signature,signing}*.mjs
                 ├─ yes ─► unsigned   macos-latest, unchanged steps
                 └─ no ──► "nothing relevant changed" in log and summary
                ▼
               release-gate   ubuntu, always, permissions {}: fails unless unsigned passed or was skipped for no change
```

**Why.** A path filter kept `unsigned` off 37 of the last 40 pull requests, and a path-filtered check can never be required: GitHub waits for it forever on a PR it skips.

**Fail closed.** A base the runner cannot find runs `unsigned`. A rename or deletion counts both paths.

**Kept.** No job a pull request reaches names a secret or an environment; forks stay on hosted runners; token is `contents: read`, the verdict job's is empty. `sign` changed only in its trigger block, so its pin moved.

**Pinned.** `workflow-keys.test.mjs` holds the jobs, needs and conditions, and runs both steps in a scratch repo.

**Required.** The lead adds `release-gate` to staging's required checks after merge; no ruleset changes here.
