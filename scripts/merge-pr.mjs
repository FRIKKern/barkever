#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const REPO = "FRIKKern/barkpark";
const [pr, reviewed, ...rest] = process.argv.slice(2);
const fail = (message, status = 1) => { console.error(`merge-pr: ${message}`); process.exit(status); };
const usage = () => fail("usage: node scripts/merge-pr.mjs <barkpark PR number> <reviewed head sha> [--fixes-main] [--known-red <check>]", 2);
let flags;
try {
  flags = parseArgs({ args: rest, options: { "fixes-main": { type: "boolean" }, "known-red": { type: "string", multiple: true } } }).values;
} catch { usage(); }
const knownRed = flags["known-red"] ?? [];
if (!/^[1-9]\d*$/.test(pr ?? "") || !/^[0-9a-f]{7,40}$/.test(reviewed ?? "") || knownRed.some((name) => !name.trim() || name.startsWith("-"))) usage();

const shell = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000, killSignal: "SIGKILL" };
const auth = spawnSync("gh", ["auth", "token", "-u", "FRIKKern"], shell);
if (auth.status !== 0 || !auth.stdout.trim()) fail("could not read the GitHub token");
const env = { ...process.env, GH_TOKEN: auth.stdout.trim() };
const gh = (args) => execFileSync("gh", args, { ...shell, env });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = () => {
  const r = spawnSync("gh", ["pr", "checks", pr, "-R", REPO, "--json", "name,bucket"], { ...shell, env });
  let list;
  try { list = JSON.parse(r.stdout); } catch { fail("could not read PR checks"); }
  const buckets = ["pass", "fail", "pending", "skipping", "cancel"];
  if (!Array.isArray(list) || !list.every((c) => typeof c?.name === "string" && c.name && buckets.includes(c.bucket))) fail("could not read PR checks");
  if (r.status === 0 || (r.status === 1 && list.some((c) => c.bucket === "fail" || c.bucket === "cancel")) ||
      (r.status === 8 && list.some((c) => c.bucket === "pending"))) return list;
  fail("could not read PR checks");
};

const head = gh(["pr", "view", pr, "-R", REPO, "--json", "headRefOid", "-q", ".headRefOid"]).trim();
if (!/^[0-9a-f]{40}$/.test(head) || !head.startsWith(reviewed)) fail(`head is ${head.slice(0, 10)}, review passed ${reviewed}; review the new head first`);
const required = gh(["api", `repos/${REPO}/branches/main/protection/required_status_checks`, "-q", ".contexts[]"]).trim().split("\n").filter(Boolean);
const mainFailures = JSON.parse(gh(["api", `repos/${REPO}/commits/main/check-runs?per_page=100`, "-q", '[.check_runs[] | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out" or .conclusion == "action_required" or .conclusion == "startup_failure" or .conclusion == "stale") | .name]']));
const redOnMain = required.filter((name) => mainFailures.includes(name));
if (redOnMain.length && !flags["fixes-main"]) fail(`main is red on ${redOnMain.join(", ")}; fix main first, or pass --fixes-main for the PR that does`);
const invalid = knownRed.filter((name) => required.includes(name) || !mainFailures.includes(name));
if (invalid.length) fail(`--known-red requires a non-required check already red on main: ${invalid.join(", ")}`);
const running = () => JSON.parse(gh(["run", "list", "-R", REPO, "--commit", head, "--json", "status", "--limit", "100"])).filter((r) => r.status !== "completed").length;
const waiting = (list) => !list.length || list.some((c) => c.bucket === "pending") || running() > 0;
let list = checks();
for (let waited = 0; waiting(list); waited++) {
  if (waited >= 90) fail(`checks still running after 90 min on ${head.slice(0, 10)}`);
  await sleep(60_000);
  list = checks();
}
const verify = (list) => {
  const missing = required.filter((name) => !list.some((c) => c.name === name && c.bucket === "pass"));
  const blocking = list.filter((c) => c.bucket === "fail" || c.bucket === "cancel")
    .filter((c) => required.includes(c.name) || (!/advisory/i.test(c.name) && !knownRed.includes(c.name))).map((c) => c.name);
  blocking.push(...missing.map((name) => `${name} (required, not passed)`));
  const tally = Object.entries(Object.groupBy(list, (c) => c.bucket)).map(([b, cs]) => `${cs.length} ${b}`).join(", ");
  if (blocking.length) fail(`not merged (${tally}); blocking: ${blocking.join(", ")}`);
  return tally;
};
verify(list);
const prepushRunning = () => execFileSync("ps", ["-ww", "-axo", "command"], { encoding: "utf8" }).split("\n").some((c) => /^(?:\S*\/)?node \S*heavy\.mjs npm run prepush(?: |$)/.test(c));
for (let waited = 0; prepushRunning(); waited++) {
  if (waited === 0) console.error("merge-pr: a Barkever prepush is running against guerrilla; waiting so the deploy can't land mid-run");
  if (waited >= 30) fail("prepush still running after 30 min");
  await sleep(60_000);
}
if (gh(["pr", "view", pr, "-R", REPO, "--json", "headRefOid", "-q", ".headRefOid"]).trim() !== head) fail("head moved while waiting; run again");
list = checks();
if (waiting(list)) fail(`checks changed while waiting on ${head.slice(0, 10)}; run again`);
const tally = verify(list);
gh(["pr", "merge", pr, "-R", REPO, "--squash", "--match-head-commit", head]);
const merged = JSON.parse(gh(["pr", "view", pr, "-R", REPO, "--json", "state,mergeCommit"]));
if (merged.state !== "MERGED" || !merged.mergeCommit?.oid) fail(`#${pr} did not report a merge commit`);
console.log(`merge-pr: #${pr} ${merged.state} as ${merged.mergeCommit?.oid?.slice(0, 10)} (${tally})`);
