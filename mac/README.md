# Barkever for Mac

## Run it

```
pnpm mac ─► builds app/dist ─► electron . ─► window on http://127.0.0.1:<port>
```

The data folder is Electron's `userData` (`~/Library/Application Support/<app name>`, or `BARKEVER_USER_DATA` when set):

| File | Holds |
|---|---|
| `port` | The local port, picked once and then kept: it is the replica's origin, so it must not change |
| `ai-switch.json` | `{"on": true}` or `{"on": false}`; no file means on |
| `ai-budget.json` | Today's date and the tokens spent on it; the daily limit is `DAILY_TOKENS` in `mac/src/ai/budget.ts` |

AI finds `claude` and `codex` on the login shell's `PATH`, plus `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` (`mac/src/shell-path.ts`).

## Package, sign, notarize

```
build --release ─► select one Developer ID SHA-1 ─► sign app with hardened runtime
                ─► verify app and pinned signer ─► sign DMG with the same SHA-1
                ─► notarize DMG ─► staple DMG ─► verify signature, staple and Gatekeeper
                ─► move verified output to mac/dist

rehearse ─► verify DMG signature, staple and Gatekeeper ─► mount and copy app
         ─► verify app signature, hardened runtime and Gatekeeper ─► launch ─► Sign in ─► quit

local build with no Developer ID ─► ad hoc app with hardened runtime ─► rehearse --ad-hoc
```

Both modes check the app with `codesign --verify --deep --strict`. The release checks use `xcrun stapler validate` on the DMG and `spctl --assess` on the DMG and the copied app. The rehearsal uses its own empty profile and a mock keychain. It checks that the client starts, the service worker becomes ready and no request fails, then saves `mac/dist/rehearsal.png`.

### Owner steps for release signing

| # | Do | Check |
|---|---|---|
| 1 | Xcode › Settings › Accounts › Manage Certificates › + › **Developer ID Application** (Account Holder only) | `security find-identity -v -p codesigning` lists one `Developer ID Application: <Name> (<TEAMID>)` |
| 2 | In App Store Connect › Users and Access › Integrations, make a Team API key and download its `.p8`. Store it once: `xcrun notarytool store-credentials barkever-notary --key <path to AuthKey_<KEYID>.p8> --key-id <KEYID> --issuer <issuer UUID>`. After that the keychain holds the key, so the `.p8` can be deleted. Or use an app-specific password: `xcrun notarytool store-credentials barkever-notary --apple-id <your Apple ID> --team-id <TEAMID>`, pasting the password at the prompt, never on the command line | `xcrun notarytool history --keychain-profile barkever-notary` answers (an empty list is fine) |
| 3 | `node mac/scripts/build.mjs --release` | Output names the Developer ID and SHA-1. A passing build places the signed and stapled DMG in `mac/dist`. |
| 4 | `node mac/scripts/rehearse.mjs` | The DMG and copied app pass the signature and Gatekeeper checks before launch. |

`CSC_LINK` is refused. With multiple Developer IDs, the build lists their names and SHA-1 values and stops. Set `CSC_NAME` to one exact `<Name> (<TEAMID>)`, optionally with the `Developer ID Application:` prefix. Use the SHA-1 when a renewal leaves multiple certificates with the same name.

Use one notarization credential set. Partial, blank and mixed sets fail before packaging.

| Method | Environment |
|---|---|
| Keychain profile | Defaults to `barkever-notary`. Override with `APPLE_KEYCHAIN_PROFILE` and optionally set `APPLE_KEYCHAIN`. |
| Team API key | `APPLE_API_KEY` (the `.p8` path), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` |
| Apple ID | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` |

For local packaging without a Developer ID, run `node mac/scripts/build.mjs` and `node mac/scripts/rehearse.mjs --ad-hoc`. The mock-only tests run with `node --test mac/scripts/*.test.mjs`.
