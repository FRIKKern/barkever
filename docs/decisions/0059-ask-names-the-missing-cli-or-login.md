# 0059 Ask names the missing CLI or login and the command that fixes it

Recorded 2026-12-11 for J09 (a clean Mac account). Adds to [0039](0039-codex-reads-auth-json-only.md) and [0032](0032-codex-login-stays-in-the-owner-file.md).

```
no claude, no codex on PATH   ─► NONE: install command for Claude Code, codex login as the other way
claude says "Not logged in"   ─► CLAUDE_SIGN_IN: run `claude` once in Terminal
codex: no auth.json           ─► CODEX_SIGN_IN: run `codex login`, codex never starts
anything else                 ─► "claude: <its own message> · codex: …", as before
```

**Decision.** The texts live in `mac/src/ai/messages.mjs`. A command in backticks shows as code in the Ask and AI Edit errors. A command with a space gets a Copy button.

**Claude.** Claude Code keeps its login in the macOS keychain, so the app cannot look before it asks. It reads Claude's own answer instead: `Not logged in · Please run /login`, `Invalid API key · Please run /login`, or any text that says `run /login`. The fake `claude` answers with the first under `logged-out`.

**Codex.** The app checks for the owner's `auth.json` before it starts codex. With none, codex no longer starts a turn without a credential (0032's cost), and the owner gets the fix in place of codex's own failure.

**Proof.** `mac/src/ai.test.ts` covers no CLI, a logged-out fake claude, a signed-out codex, and a logged-in fake that still answers. `app/src/ui/error-text.test.ts` renders each message. `app/e2e/j07-ask.spec.ts` shows them in the Ask panel. No real `claude` or `codex` ran. The logged-out text comes from Claude Code, not from a probe in this repo.
