# Releasing Barkever for Mac

```
pull request ─► job changes (ubuntu): a watched release path changed?
   ├─ yes ─► job unsigned (macos): no environment, no secrets ─► tests ─► skip-path dry run ─► ad hoc DMG
   └─ no ──► "nothing relevant changed"
             ▼
          job release-gate (always): green when unsigned passed or was rightly skipped

Release workflow, dispatched on main with tag=vX.Y.Z
   │
   ├─ job verify (no environment, no secrets, main's own release-source.mjs)
   │     tag exists? its commit an ancestor of origin/main?
   │     the latest completed ci.yml push run on staging or main for that exact SHA green on every required check?
   │     no ──► ::error:: "not on main" / "no ci.yml push run" / "required check X not green" ─► nothing signed
   │     yes ─► output sha
   ▼
job sign (needs verify, environment: release, which deploys only from main) ─► checkout the verified SHA, not the tag
                │
                ├─ release-gate.mjs gets HAS_<NAME>=true/false only: are the secrets there?
                │     no ──► ::notice:: "stays ad-hoc signed, missing: …" ─► build ad hoc ─► artifact barkever-mac-vX.Y.Z-ad-hoc  (green)
                │     yes
                ▼
   Developer ID G2 intermediate ◄─ apple.com, SHA-256 pinned, mismatch fails
   temp keychain (random password) ◄─ MACOS_CERT_P12_BASE64 + MACOS_CERT_PASSWORD
   $RUNNER_TEMP/…/notary.p8 (600)  ◄─ ASC_KEY_P8_BASE64        (or APPLE_ID + APPLE_APP_PASSWORD)
                │
   build.mjs --release: electron-builder signs inside-out, Developer ID,
                        --options runtime, --timestamp, mac/entitlements.plist
                        ─► sign DMG ─► notarytool submit --wait ─► staple DMG ─► staple app ─► signed ZIP + update-<arch>.json
                        rejected ─► submission id + notarytool log in the job output
                │
   verify: codesign -dv · stapler validate app + DMG · spctl -a -vv app · spctl -a -vv -t install DMG   (any rejection fails the job)
   rehearse.mjs --release: mount, copy, launch the notarised app
                │
   artifact barkever-mac-vX.Y.Z-developer-id ─► owner attaches it to a GitHub release
            (a -signtest tag adds -DO-NOT-PUBLISH to the name: draft or prerelease only)
   always: restore the search list, delete the keychain, then delete the decoded files and the folder, even if a step before failed
```

## Only reviewed, merged, green code is signed

The `release` environment deploys only from `main`, and admins cannot bypass that. So only a run of `main`'s own `release.yml` can reach the secrets, and a tag cannot bring its own workflow or its own check. Signing starts only from a manual dispatch of the Release workflow on `main`, with the tag as input. Tag pushes run nothing.

First the `verify` job runs `main`'s copy of `mac/scripts/release-source.mjs`, with no environment and a read-only token. It checks three things:

- The tag is `vX.Y.Z` or a prerelease like `v1.2.3-rc.1`, it exists, and its commit is an ancestor of `origin/main`. Only the promote bot moves `main`, and only after CI is green on `staging`.
- The latest completed run of `.github/workflows/ci.yml`, from a `push` to `staging` or `main` for that exact SHA, has every required check from `main`'s ruleset as a job that concluded `success`. Commit statuses and check runs from other workflows never count. A commit that landed inside a multi-commit push never had its own CI run, so it is refused.
- `main` has a ruleset that names required checks. Without one, the job refuses.

Any failure stops the run with an `::error::` that names the reason. Otherwise `verify` outputs the SHA, and `sign` checks out that SHA rather than the tag name, so moving the tag afterwards changes nothing.

The environment has no required reviewer. Every agent acts as the owner's GitHub account, so approving your own deployment would isolate nothing. Optional future hardening:

- A separate bot GitHub identity for agents would give true isolation. That needs a new account, which is the owner's call, and it is not planned.
- A tag ruleset on `v*` that blocks updating and deleting tags. Since agents act as the owner, this only stops accidents.

## Secrets

Every secret is an **environment secret of `release`**, never a repository secret. Set it in the UI under Settings › Environments › `release` › Environment secrets, or with `gh secret set <NAME> --env release -R FRIKKern/barkever`. That command reads stdin or prompts, so the value never lands in shell history. **Never** run `gh secret set -R …` without `--env release`: that makes a repository secret, which every workflow can read. The `release` environment deploys only from `main`, and only the `sign` job names it, so no pull request or tag run, from this repo or a fork, can reach the secrets. `scripts/workflow-keys.test.mjs` fails in any of these cases:

- another job names a signing secret;
- a tag push can start the release workflow;
- `sign` stops requiring a dispatch on `main`, `environment: release` and `needs: verify`;
- `sign` checks out anything but `verify`'s SHA;
- the gate gets more than booleans.

| Secret | What it is | Where the owner gets it | How to set it |
|---|---|---|---|
| `APPLE_TEAM_ID` | The 10-character Team ID | developer.apple.com › Account › Membership details | `gh secret set APPLE_TEAM_ID --env release` and paste |
| `MACOS_CERT_P12_BASE64` | The **Developer ID Application** certificate and its private key, as a `.p12` | Create it (Account Holder only) in Xcode › Settings › Accounts › Manage Certificates › + › Developer ID Application. Then Keychain Access › My Certificates › right-click it › Export › `.p12`, with a password | `base64 -i DeveloperID.p12 \| gh secret set MACOS_CERT_P12_BASE64 --env release`, then delete the `.p12` |
| `MACOS_CERT_PASSWORD` | The `.p12` export password | The one chosen at export | `gh secret set MACOS_CERT_PASSWORD --env release` and paste |
| `ASC_KEY_P8_BASE64` | App Store Connect API key, preferred for notarising | App Store Connect › Users and Access › Integrations › App Store Connect API › Team Keys › +, Developer access. The `.p8` downloads only once | `base64 -i AuthKey_<KEYID>.p8 \| gh secret set ASC_KEY_P8_BASE64 --env release` |
| `ASC_KEY_ID` | That key's ID | Key ID column on the same page | `gh secret set ASC_KEY_ID --env release` |
| `ASC_ISSUER_ID` | The issuer UUID | Issuer ID above the key list | `gh secret set ASC_ISSUER_ID --env release` |
| `APPLE_ID` | Fallback only: a team member's Apple Account email | | `gh secret set APPLE_ID --env release` |
| `APPLE_APP_PASSWORD` | Fallback only: an app-specific password for that account | account.apple.com › Sign-In and Security › App-Specific Passwords | `gh secret set APPLE_APP_PASSWORD --env release` |

Signing needs the first three. Notarising needs all three `ASC_*`, or else both fallback secrets. When both sets are there, the API key wins.

## How the job handles secrets

- **No dependency cache:** `sign` installs from the lockfile with no pnpm cache, so nothing a pull request run cached can reach the signing job.

- **The gate** gets `HAS_<NAME>` booleans only. Each value goes only to the step that uses it.
- **The `.p12` password** reaches LibreSSL only through `-passin env:`. The job re-wraps the identity under a random throwaway password, which is the only one `security import -P` sees.
- **Apple's tools have no env or stdin option:** the keychain passwords on argv are throwaway values too, and masked. The Apple ID fallback still hands `APPLE_APP_PASSWORD` to `notarytool --password` on argv. Prefer the API key, which puts no secret on argv.
- **Decoded files** go under `$RUNNER_TEMP/barkever-signing` (folder 700, files 600) and are deleted at the end, even when a keychain command fails.
- **The Developer ID G2 intermediate** comes from `https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer`, pinned to SHA-256 `f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a`. That hash was taken from the download on 2026-12-09, and the certificate was checked to chain to macOS's built-in "Apple Root CA". It expires on 2031-09-17. When Apple replaces it, update the hash in `release.yml` from Apple's Certificate Authority page.
- **Entitlements:** `mac/entitlements.plist` grants only `com.apple.security.cs.allow-jit`, which V8 needs under the hardened runtime. `allow-unsigned-executable-memory` was dropped after `v0.1.0-signtest.1` (run 48472100415) passed notarisation and the install-and-launch rehearsal; the next signtest proves the build still launches without it. If that rehearsal fails, put it back. `mac/entitlements.ad-hoc.plist` keeps it for now: ad hoc builds are never notarised or shipped, and nothing requires the two files to match.

## While secrets are missing

In a dispatched release, the gate prints one `::notice::` that names every missing secret and says the build stays ad-hoc signed. Then the job builds ad hoc, uploads the DMG and stays green. Pull requests always take this path: the `unsigned` job runs the gate with no secrets at all, whenever a watched path changed ([0057](docs/decisions/0057-release-gate-always-runs.md)). Partial or blank secrets count as missing. An ad hoc build has no ZIP and no `update-<arch>.json`, and it never auto-updates.

## Release steps

1. Bump `version` in `mac/package.json`, then land it.
2. Wait until that commit is on `main` and its `ci.yml` push run is green.
3. Tag that commit `vX.Y.Z` and push the tag: `git tag vX.Y.Z <sha> && git push origin vX.Y.Z`. The push starts nothing.
4. Run the Release workflow on `main` with the tag (a prerelease such as `v1.2.3-rc.1` works too): `gh workflow run release.yml --ref main -f tag=vX.Y.Z -R FRIKKern/barkever`, or use Actions › release › Run workflow.
5. Download the `barkever-mac-vX.Y.Z-developer-id` artifact from the run.
6. `gh release create vX.Y.Z --draft Barkever-X.Y.Z-arm64.dmg Barkever-X.Y.Z-arm64.zip update-arm64.json`, check it, then publish it.

### Signing test builds never ship

A tag with `-signtest` in it, like `v0.1.0-signtest.1`, exists only to prove signing, notarising and the launch rehearsal. Its artifact is named `barkever-mac-<tag>-developer-id-DO-NOT-PUBLISH`, and `mac/scripts/release-gate.test.mjs` fails if that marker leaves the workflow.

Such a build must only ever be a **draft** or a **prerelease**: never published as a full release, never marked latest. Every installed app reads its update feed from `releases/latest/download/update-<arch>.json`, and GitHub points `releases/latest` at the newest published release that is not a prerelease. A published signtest would therefore be offered as an update to everyone. If you attach one at all, use `gh release create <tag> --draft --prerelease --latest=false …` and never run `gh release edit <tag> --draft=false` without `--prerelease`. Usually just keep the artifact and skip the release.

## Updates: Squirrel.Mac, not Sparkle

The app reads `releases/latest/download/update-<arch>.json`, checks the ZIP's SHA-256, then hands it to Electron's `autoUpdater` (Squirrel.Mac/ShipIt). Squirrel.Mac installs an update only when the new bundle's code signature satisfies the running app's designated requirement: the same Developer ID team and bundle id. The app turns updates off unless it carries a Developer ID signature itself. So the signing above is what makes updates verifiable, and no Sparkle EdDSA key is needed. The feed needs no change: `build.mjs --release` already writes the stapled ZIP and its manifest. The latest release must carry both.

Barkever checks the ZIP’s size and SHA-256 again as it serves the verified bytes to Squirrel. A mismatch (`integrity`) or an incomplete handoff (`transfer`) blocks restart. With `ElectronSquirrelPreventDowngrades` set to `true` in the app’s Info.plist, Squirrel also checks for downgrades at download time. That check does not cover replacement of the staged app in the ShipIt cache after `update-downloaded`.

With the downgrade guard enabled, Squirrel requires both the running version and the update version to be exactly `N.N.N`. Automatic updates cannot move to or from prereleases such as `1.2.3-rc.1` or versions with build metadata such as `1.2.3+build.2`. Even `1.2.3-rc.1` → `1.2.3` requires a manual DMG install. Barkever checks both versions before requesting the ZIP and directs users to install the DMG manually.

## Verify a build by hand

```
codesign -dv --verbose=4 Barkever.app          # Authority=Developer ID Application: …, flags=0x10000(runtime), Timestamp=…
codesign --verify --deep --strict Barkever.app
xcrun stapler validate Barkever.app            # The validate action worked!
xcrun stapler validate Barkever-X.Y.Z-arm64.dmg
spctl -a -vv Barkever.app                      # accepted, source=Notarized Developer ID
spctl -a -vv -t install Barkever-X.Y.Z-arm64.dmg
```

Local signed builds from the keychain are in [mac/README.md](mac/README.md).

## Rehearse an update without publishing

```
older developer-id artifact ─► temp Applications/Barkever.app ─► launch (mock keychain, temp profile)
newer developer-id artifact ─► http://127.0.0.1:<port 0>/update-<arch>.json ◄── BARKEVER_UPDATE_FEED
   app menu "Restart to Update to X" ─► quit ─► ShipIt swaps the bundle ─► relaunch reports X, "Up to Date"
```

`node mac/scripts/rehearse-update.mjs <older artifact folder> <newer artifact folder>` takes two unzipped `release.yml` artifacts. It needs no GitHub release and never reads the public feed. The app version comes from `mac/package.json`, not the tag, so the newer build needs a bumped version. The script relaunches the replaced bundle itself: Squirrel's own relaunch goes through LaunchServices without the test env and arguments, so it would open the real profile and Keychain. `mac/scripts/native-update.test.mjs` covers that relaunch with fixture bundles. Evidence (codesign, spctl, versions, About panel screenshots) lands in a `barkever-update-rehearsal-*-evidence` folder in `$TMPDIR`.
