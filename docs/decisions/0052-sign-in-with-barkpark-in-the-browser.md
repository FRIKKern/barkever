# 0052 Sign in with Barkpark in the system browser

Accepted 2026-12-10.

```
window ─start─► app/src/server ─device/start─► Barkpark Cloud      (device_code stays in the server)
   │  ◄─ code + page (origin checked) ─┘
   ├─ window.open ─► main ─► shell.openExternal ─► user approves (Google / SSO)
   └─poll every interval─► server ─device/poll─► Cloud ─► session
                              ├─ /v1/me, /v1/barkparks ─► app-token {workspace} for BARKPARK_URL
                              ├─ HEAD the barkever workspace (refused ─► revoke)
                              ├─ Cloud logout
                              └─ sealed bk_session {kind: app} ─► main ─► safeStorage vault
```

**Decision.** The Mac app signs in through `bp login --device`'s Cloud device flow. The local server runs it because only `app/src/server` talks to Barkpark (0003), and the cookie path from 0020 already puts the result in the vault. The window only sees the code, the page and the state.

**Why.** No password in the app, and Google or SSO works because the browser is already signed in.

**Instead of.** An embedded webview (it cannot use the browser's sign-in). A main-process client (that would add a second Barkpark client and a second vault path).

**Open.** The app asks Cloud for an app token in its own workspace (`barkever`, or `barkever-test` in E2E). Until barkpark #36383 deploys, Cloud ignores that and binds the token to the bootstrap workspace (`default` on guerrilla). The read check then catches it, revokes the token and offers email and password. Only the Mac app serves the flow (`BARKEVER_BROWSER_SIGN_IN=1`).
