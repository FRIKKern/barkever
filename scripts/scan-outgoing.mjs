#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { knownSecrets, secretPatterns } from "./secrets.mjs";

const git = (args) => execFileSync("git", ["--no-replace-objects", ...args], { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "ignore"] });
const hasOrigin = () => { try { git(["rev-parse", "--verify", "-q", "refs/remotes/origin/main"]); return true; } catch { return false; } };
const fail = (message, status = 1) => { console.error(`scan-outgoing: ${message}`); process.exit(status); };
const [range = hasOrigin() ? "refs/remotes/origin/main..HEAD" : "HEAD", ...extra] = process.argv.slice(2);
if (!range || range.startsWith("-") || extra.length) fail("usage: node scripts/scan-outgoing.mjs [revision-range]", 2);

let secrets;
try { secrets = knownSecrets(); }
catch { fail("could not read local secrets"); }
if (!secrets.length) console.error("scan-outgoing: no known tokens found in ~/.config/barkpark/config.json or app/.env.local; key patterns only");

let commits;
let bad = 0;
try {
  commits = git(["rev-list", range, "--"]).split("\n").filter(Boolean);
  for (const sha of commits) {
    const text = git(["show", "--text", "--diff-merges=first-parent", "--no-ext-diff", "--no-textconv", "--no-notes", "--no-color", "--format=%B", sha, "--"]);
    const literal = secrets.filter((s) => text.includes(s)).length;
    const pattern = secretPatterns.filter((p) => p.test(text)).length;
    if (literal + pattern) { bad++; console.log(`${sha.slice(0, 10)}  ✗ ${literal} known token(s), ${pattern} key pattern(s)`); }
  }
} catch {
  fail("could not read outgoing commits");
}
if (bad) fail(`${bad} commit(s) hold secrets — do not push`);
console.log(`scan-outgoing: ok (${commits.length} commit(s), ${secrets.length} known tokens checked)`);
