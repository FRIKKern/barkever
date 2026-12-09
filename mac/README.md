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
node mac/scripts/build.mjs
        │
        │ which identity?   CSC_LINK set ─────────────────────────► refuse (keychain only)
        │                   CSC_NAME set ─► one exact Developer ID name or SHA-1 ─► that cert, else refuse
        │                   else the keychain's Developer ID Application identities:
        │                     one ────────────────────────────────► that one
        │                     two or more ────────────────────────► refuse, list names + SHA-1s
        │                     none ───────────────────────────────► ad hoc "-"
        │
        ├─ ad hoc ──────► sign "-", hardened runtime, entitlements.ad-hoc.plist, no notarizing ─┐
        │                                                                                       ▼
        └─ Developer ID ► sign, hardened runtime, entitlements.plist ─► notarize ─► staple ──► mac/dist/Barkever.app
                                                                        │                      mac/dist/Barkever-<v>-<arch>.dmg
                                                      keychain profile barkever-notary   (main path)
                                                      APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD (any set: wins)
                                                      APPLE_API_KEY, _KEY_ID, _ISSUER    (any set: the API key)

        then: codesign --verify --deep --strict, runtime flag, exactly the chosen signer,
              stapler validate (Developer ID) ─► else exit 1

node mac/scripts/rehearse.mjs ─► mount DMG ─► copy to a temp Applications ─► codesign --verify --deep --strict
                                 ─► runtime flag ─► [Developer ID: spctl --assess, stapler validate]
                                 ─► launch ─► Sign in, client ran (service worker ready), no request at 0 or >= 400 ─► quit ─► detach, delete temp
```

Both plists allow JIT and unsigned executable memory. Only the ad hoc one also turns off library validation, because ad hoc code has no team ID to match. CI signs from secrets instead of the keychain: see [RELEASING.md](../RELEASING.md).

The build's first line names the path it took. Prepush never runs the rehearsal, so run it by hand after a build. It uses its own empty profile and a mock keychain, and saves `mac/dist/rehearsal.png`.

### Owner steps: switch on real signing

| # | Do | Check |
|---|---|---|
| 1 | Xcode › Settings › Accounts › Manage Certificates › + › **Developer ID Application** (Account Holder only) | `security find-identity -v -p codesigning` lists one `Developer ID Application: <Name> (<TEAMID>)` |
| 2 | In App Store Connect › Users and Access › Integrations, make a Team API key and download its `.p8`. Store it once: `xcrun notarytool store-credentials barkever-notary --key <path to AuthKey_<KEYID>.p8> --key-id <KEYID> --issuer <issuer UUID>`. After that the keychain holds the key, so the `.p8` can be deleted. Or use an app-specific password: `xcrun notarytool store-credentials barkever-notary --apple-id <your Apple ID> --team-id <TEAMID>`, pasting the password at the prompt, never on the command line | `xcrun notarytool history --keychain-profile barkever-notary` answers (an empty list is fine) |
| 3 | `node mac/scripts/build.mjs`, with no env vars | First line: `Signing with Developer ID <Name> (<TEAMID>) from the keychain; notarizing with keychain profile barkever-notary.` |
| 4 | `node mac/scripts/rehearse.mjs` | Table shows `Developer ID Application: …`, and the `spctl --assess` and `xcrun stapler validate` rows pass |

If the keychain holds two Developer IDs, the build refuses and lists each name with its SHA-1. Pick one with `CSC_NAME="<Name> (<TEAMID>)"`, or with the SHA-1 when a renewal left two certs with the same name. A copied `Developer ID Application:` prefix is dropped. Anything that isn't exactly one Developer ID refuses: a shorthand, a dev cert, a self-made cert or a typo. The build signs by SHA-1, so electron-builder can't fall back to another cert. To pass notary credentials in the shell instead of the profile, set `APPLE_API_KEY` (the `.p8` path), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Or set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. If only some of a set are there, the build fails; it doesn't fall back to the profile.
