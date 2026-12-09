# Releasing Barkever for Mac

```
pull request / dispatch ─► job check: no environment, no secrets ─► gate tests ─► skip-path dry run ─► ad hoc DMG

tag vX.Y.Z ─► job sign (environment: release, only v* tags may deploy) ─► macos-latest
                │
                ├─ release-gate.mjs: are the secrets there?
                │     no ──► ::notice:: "stays ad-hoc signed, missing: …" ─► build ad hoc ─► artifact barkever-mac-ad-hoc  (green)
                │     yes
                ▼
   temp keychain (random password) ◄─ MACOS_CERT_P12_BASE64 + MACOS_CERT_PASSWORD
   $RUNNER_TEMP/…/notary.p8 (600)  ◄─ ASC_KEY_P8_BASE64        (or APPLE_ID + APPLE_APP_PASSWORD)
                │
   build.mjs --release: electron-builder signs inside-out, Developer ID,
                        --options runtime, --timestamp, mac/entitlements.plist
                        ─► sign DMG ─► notarytool submit --wait ─► staple DMG ─► staple app ─► signed ZIP + update-<arch>.json
                │
   verify: codesign -dv · stapler validate app + DMG · spctl -a -vv app · spctl -a -vv -t install DMG   (any rejection fails the job)
   rehearse.mjs --release: mount, copy, launch the notarised app
                │
   artifact barkever-mac-developer-id ─► owner attaches it to a GitHub release
   always: delete the keychain, restore the search list, delete the decoded files
```

## Secrets

Every secret is an **environment secret of `release`**: Settings › Environments › `release` › Environment secrets. Never add them as repository secrets. The `release` environment lets only `v*` tags deploy, and only the `sign` job names it, so no pull request run, same-repo or fork, can reach them. `scripts/workflow-keys.test.mjs` fails if any other job names a signing secret.

Set each with `gh secret set <NAME> --env release -R FRIKKern/barkever`; it reads stdin or prompts, so the value never lands in shell history.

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

## While secrets are missing

On a tag, the gate prints one `::notice::` that names every missing secret and says the build stays ad-hoc signed. Then the job builds ad hoc, uploads the DMG and stays green. Pull requests and dispatches always take this path: the `check` job runs the gate with no secrets at all. Partial or blank secrets count as missing. An ad hoc build has no ZIP and no `update-<arch>.json`, and it never auto-updates.

## Release steps

1. Bump `version` in `mac/package.json`, then land it.
2. The owner tags `vX.Y.Z` on `main` and pushes the tag. Only that tag push signs. `workflow_dispatch` runs the secret-free `check` job on any ref.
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
