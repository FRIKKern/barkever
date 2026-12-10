# 0052 Sign in with Barkpark in the system browser

Accepted 2026-12-10.

```
window ─start─► app/src/server ─device/start─► Barkpark Cloud      (device_code stays in the server)
   │  ◄─ code + page (origin checked) ─┘
   ├─ window.open ─► main ─► shell.openExternal ─► user approves (Google / SSO)
   └─poll every interval─► server ─device/poll─► Cloud ─► session
                              ├─ /v1/me, /v1/barkparks ─► app-token for BARKPARK_URL
                              ├─ HEAD the barkever workspace (refused ─► revoke)
                              ├─ Cloud logout
                              └─ sealed bk_session {kind: app} ─► main ─► safeStorage vault
```

**Decision.** The Mac app signs in through `bp login --device`'s Cloud device flow. The local server runs it because only `app/src/server` talks to Barkpark (0003), and the cookie path from 0020 already puts the result in the vault. The window only sees the code, the page and the state.

**Why.** No password in the app, and Google or SSO works because the browser is already signed in.

**Instead of.** An embedded webview (it cannot use the browser's sign-in). A main-process client (that would add a second Barkpark client and a second vault path).

**Open.** Cloud's app token is bound to the instance's bootstrap workspace and fails `/v1/auth/me`. Barkever needs one for `barkever`. Until Cloud mints that, the app says to use email and password.
