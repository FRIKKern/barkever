# Releasing Barkever for Mac

```
pull request / dispatch off a tag ─► job unsigned: no environment, no secrets ─► tests ─► skip-path dry run ─► ad hoc DMG

tag vX.Y.Z (push, or dispatch on the tag) ─► job sign (environment: release, only v* tags may deploy) ─► macos-latest
                │
                ├─ release-source.mjs, before any secret: tag commit on main? every required check green on it?
                │     no ──► ::error:: "tag commit is not on main" / "required check X not green on <sha>" ─► nothing signed
                │
                ├─ release-gate.mjs gets HAS_<NAME>=true/false only: are the secrets there?
                │     no ──► ::notice:: "stays ad-hoc signed, missing: …" ─► build ad hoc ─► artifact barkever-mac-ad-hoc  (green)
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
   artifact barkever-mac-developer-id ─► owner attaches it to a GitHub release
   always: restore the search list, delete the keychain, then delete the decoded files and the folder, even if a step before failed
```

## A tag signs only reviewed, merged, green code

`v*` tags are the only refs the `release` environment accepts, but anyone who can push could tag any commit. So before any secret enters the job, `mac/scripts/release-source.mjs` checks two things with the job's read-only token. It checks that the tag's commit is on `main`, which only the promote bot moves after CI is green on `staging`. Then it checks that every required check in `main`'s ruleset concluded `success` on that exact commit. If `main` had no ruleset, every unconditional `ci.yml` job would count. Either failure stops the job with an `::error::` that names the reason, and nothing is signed.

The environment has no required reviewer. Every agent acts as the owner's GitHub account, so approving your own deployment would isolate nothing. Optional future hardening: a separate bot GitHub identity for agents would give true isolation. That needs a new account, which is the owner's call, and it is not planned.

## Secrets

Every secret is an **environment secret of `release`**, never a repository secret. Set it in the UI under Settings › Environments › `release` › Environment secrets, or with `gh secret set <NAME> --env release -R FRIKKern/barkever`. That command reads stdin or prompts, so the value never lands in shell history. **Never** run `gh secret set -R …` without `--env release`: that makes a repository secret, which every workflow can read. The `release` environment lets only `v*` tags deploy, and only the `sign` job names it, so no pull request run, from this repo or a fork, can reach the secrets. `scripts/workflow-keys.test.mjs` fails in four cases: another job names a signing secret, the sign job loses its environment or its tag condition, the gate gets more than booleans, or a secret is touched before the tag check.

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

- **The gate** gets `HAS_<NAME>` booleans only. Each value goes only to the step that uses it.
- **The `.p12` password** reaches LibreSSL only through `-passin env:`. The job re-wraps the identity under a random throwaway password, which is the only one `security import -P` sees.
- **Apple's tools have no env or stdin option:** the keychain passwords on argv are throwaway values too, and masked. The Apple ID fallback still hands `APPLE_APP_PASSWORD` to `notarytool --password` on argv. Prefer the API key, which puts no secret on argv.
- **Decoded files** go under `$RUNNER_TEMP/barkever-signing` (folder 700, files 600) and are deleted at the end, even when a keychain command fails.
- **The Developer ID G2 intermediate** comes from `https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer`, pinned to SHA-256 `f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a`. That hash was taken from the download on 2026-12-09, and the certificate was checked to chain to macOS's built-in "Apple Root CA". It expires on 2031-09-17. When Apple replaces it, update the hash in `release.yml` from Apple's Certificate Authority page.
- **`allow-unsigned-executable-memory`** stays in `mac/entitlements.plist` for now. Try dropping it once the first signed build is shown to launch.

## While secrets are missing

On a tag, the gate prints one `::notice::` that names every missing secret and says the build stays ad-hoc signed. Then the job builds ad hoc, uploads the DMG and stays green. Pull requests and dispatches off a tag always take this path: the `unsigned` job runs the gate with no secrets at all. Partial or blank secrets count as missing. An ad hoc build has no ZIP and no `update-<arch>.json`, and it never auto-updates.

## Release steps

1. Bump `version` in `mac/package.json`, then land it.
2. Once `main` holds the release commit and its checks are green, the owner tags that commit `vX.Y.Z` and pushes the tag. A tag push, or a dispatch on the tag, signs. A dispatch on any other ref runs only the secret-free `unsigned` job.
3. Download the `barkever-mac-developer-id` artifact from the run.
4. `gh release create vX.Y.Z --draft Barkever-X.Y.Z-arm64.dmg Barkever-X.Y.Z-arm64.zip update-arm64.json`, check it, then publish it.

## Updates: Squirrel.Mac, not Sparkle

The app reads `releases/latest/download/update-<arch>.json`, checks the ZIP's SHA-256, then hands it to Electron's `autoUpdater` (Squirrel.Mac/ShipIt). Squirrel.Mac installs an update only when the new bundle's code signature satisfies the running app's designated requirement: the same Developer ID team and bundle id. The app turns updates off unless it carries a Developer ID signature itself. So the signing above is what makes updates verifiable, and no Sparkle EdDSA key is needed. The feed needs no change: `build.mjs --release` already writes the stapled ZIP and its manifest. The latest release must carry both.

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
