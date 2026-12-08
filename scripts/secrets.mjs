import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { parseEnv } from "node:util";

export const secretPatterns = [/sk-ant-[A-Za-z0-9_-]{20,}/, /sk-proj-[A-Za-z0-9_-]{20,}/, /\bgh[opsur]_[A-Za-z0-9]{30,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bbpsess_[A-Za-z0-9_-]{16,}/, /\bxox[abeprs]-[A-Za-z0-9-]{10,}/, /\bnpm_[A-Za-z0-9]{30,}/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk-[A-Za-z0-9]{32,}\b/, /(ANTHROPIC|OPENAI|CODEX)_API_KEY\s*=\s*\S+/];

const PUBLIC_DEFAULTS = new Set(["barkpark-dev-token"]);

export function knownSecrets() {
  const found = [];
  const cfgPath = `${homedir()}/.config/barkpark/config.json`;
  if (existsSync(cfgPath)) {
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    for (const t of [cfg.token, cfg.cloud_token, ...(cfg.known_servers ?? []).map((s) => s.token)]) {
      if (t && t.length > 12 && !PUBLIC_DEFAULTS.has(t)) found.push(t);
    }
  }
  const envPath = new URL("../app/.env.local", import.meta.url);
  if (existsSync(envPath)) for (const [name, value] of Object.entries(parseEnv(readFileSync(envPath, "utf8")))) {
    if (/(PASSWORD|SECRET|TOKEN|KEY|EMAIL)/.test(name) && value.length >= 8) found.push(value);
  }
  return [...new Set(found)];
}
