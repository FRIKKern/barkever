export const CLAUDE_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash'
export const NONE = `Barkever uses your own Claude Code or ChatGPT (Codex). Neither is installed for this user. Install Claude Code in Terminal with \`${CLAUDE_INSTALL}\`, then run \`claude\` once and sign in. To use ChatGPT instead, install Codex and run \`codex login\`.`
export const CLAUDE_SIGN_IN = 'Claude Code is installed but not signed in. Run `claude` in Terminal once and sign in.'
export const CODEX_SIGN_IN = 'Codex is installed but not signed in. Run `codex login` in Terminal once and sign in.'
