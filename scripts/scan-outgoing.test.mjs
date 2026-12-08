import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanup } from "./test-cleanup.mjs";

const root = new URL("..", import.meta.url).pathname;
const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...inherited } = process.env;
const env = { ...inherited, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const temp = mkdtempSync(join(tmpdir(), "scan-"));
cleanup([temp]);
const long = "A1b2C3d4".repeat(5);
const known = "known-value-".concat(long);
const knownMail = "owner-".concat(long, "@example.test");

function outgoing(commit, envLocal = `export X_TOKEN=${known}\nBARKEVER_E2E_EMAIL=${knownMail}\n`, config, args = []) {
  const top = mkdtempSync(join(temp, "scan-"));
  const origin = join(top, "origin.git");
  const repo = join(top, "repo");
  const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { env });
  execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
  mkdirSync(join(repo, "scripts"));
  mkdirSync(join(repo, "app"));
  for (const f of ["scan-outgoing.mjs", "secrets.mjs"]) cpSync(join(root, "scripts", f), join(repo, "scripts", f));
  writeFileSync(join(repo, "app/.env.local"), envLocal);
  writeFileSync(join(repo, ".gitignore"), "app/.env.local\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main");
  commit(repo, git);
  if (config) {
    mkdirSync(join(top, ".config/barkpark"), { recursive: true });
    writeFileSync(join(top, ".config/barkpark/config.json"), JSON.stringify(config));
  }
  return spawnSync("node", ["scripts/scan-outgoing.mjs", ...args], { cwd: repo, env: { ...env, HOME: top }, encoding: "utf8" });
}
const file = (name, text, attrs) => (repo, git) => {
  if (attrs) writeFileSync(join(repo, ".gitattributes"), attrs);
  writeFileSync(join(repo, name), text);
  git("add", ".");
  git("commit", "-qm", "add");
};

const caught = {
  "a known value in a diff": [file("a.txt", known), known],
  "a known value in a message": [(_, git) => git("commit", "-q", "--allow-empty", "-m", `oops ${known}`), known],
  "a known value in a file with a NUL byte": [file("a.bin", `\0\0${known}\0`), known],
  "a known value in a file marked -diff": [file("a.txt", known, "a.txt -diff\n"), known],
  "the login email": [file("a.txt", knownMail), knownMail],
  gho_: [file("a.txt", "gho_".concat(long)), "gho_".concat(long)],
  bpsess_: [file("a.txt", "bpsess_".concat(long)), "bpsess_".concat(long)],
  "xoxb-": [file("a.txt", "xoxb-".concat(long)), "xoxb-".concat(long)],
  npm_: [file("a.txt", "npm_".concat(long)), "npm_".concat(long)],
  ghu_: [file("a.txt", "ghu_".concat(long)), "ghu_".concat(long)],
  ghs_: [file("a.txt", "ghs_".concat(long)), "ghs_".concat(long)],
  ghr_: [file("a.txt", "ghr_".concat(long)), "ghr_".concat(long)],
  "sk-ant-": [file("a.txt", "sk-ant-".concat(long)), "sk-ant-".concat(long)],
  "a PEM private key": [file("a.txt", "-----BEGIN RSA ".concat("PRIVATE KEY-----\n", long)), long],
};
for (const [name, [commit, secret]] of Object.entries(caught)) test(`catches ${name} and never prints it`, () => {
  const r = outgoing(commit);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes(secret));
});

test("clean commits pass and name how many tokens were checked", () => {
  const r = outgoing(file("a.txt", "just words\n"));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok \(1 commit\(s\), 2 known tokens checked\)/);
  assert.doesNotMatch(r.stderr, /no known tokens/);
});

for (const [where, config, value] of [["token", { token: known }, known], ["cloud_token", { cloud_token: known }, known], ["a known server's token", { known_servers: [{ token: known }] }, known]]) test(`catches the Barkpark config's ${where} and never prints it`, () => {
  const r = outgoing(file("a.txt", value), "", config);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes(value));
});

test("the public dev default in the Barkpark config is no secret: a commit may name it, and it isn't counted", () => {
  const dev = "barkpark-dev-".concat("token");
  const r = outgoing(file("a.txt", dev), "", { token: dev });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /no known tokens/);
});

test("no env and no config still scans for key patterns, and says it had no known tokens to check", () => {
  const clean = outgoing(file("a.txt", "just words\n"), "");
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stderr, /scan-outgoing: no known tokens .* key patterns only/);
  assert.equal(outgoing(file("a.txt", "gho_".concat(long)), "").status, 1);
});

test("catches a token introduced by a merge and keeps it out of output", () => {
  const r = outgoing((repo, git) => {
    git("switch", "-qc", "side");
    file("b.txt", "side")(repo, git);
    git("switch", "-q", "main");
    file("a.txt", "main")(repo, git);
    git("merge", "-q", "--no-commit", "side");
    file("resolution.txt", known)(repo, git);
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /1 commit\(s\) hold secrets/);
  assert.ok(!(r.stdout + r.stderr).includes(known));
});

test("scans the commit Git will push even when a local replacement points to a clean tree", () => {
  const r = outgoing((repo, git) => {
    file("a.txt", known)(repo, git);
    git("replace", "HEAD", "HEAD~1");
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /1 commit\(s\) hold secrets/);
  assert.ok(!(r.stdout + r.stderr).includes(known));
});

test("dotenv comments do not become part of the token", () => {
  const r = outgoing(file("a.txt", known), `X_TOKEN="${known}" # synthetic token\n`);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /1 known token\(s\)/);
  assert.ok(!(r.stdout + r.stderr).includes(known));
});

test("rejects option-like revisions and hides invalid revision text", () => {
  const option = outgoing(() => {}, undefined, undefined, ["--all"]);
  assert.equal(option.status, 2, option.stdout + option.stderr);
  const invalid = outgoing(() => {}, undefined, undefined, [known]);
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stderr, /could not read outgoing commits/);
  assert.ok(!(invalid.stdout + invalid.stderr).includes(known));
});
