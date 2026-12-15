#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { RISKY } from "./risky.mjs";

const [branch, option, reviewed, ...extra] = process.argv.slice(2);
if (!branch || branch.startsWith("-") || ["main", "staging"].includes(branch) ||
    (option !== undefined && (option !== "--reviewed" || !reviewed || reviewed.startsWith("-"))) || extra.length) {
  console.error("usage: node scripts/land.mjs <branch> --reviewed <sha>");
  process.exit(2);
}

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const step = (label, cmd, args, cwd, undo = () => "", state = "main is untouched") => {
  console.error(`land: ${label}`);
  try { execFileSync(cmd, args, { cwd, stdio: "inherit" }); }
  catch { console.error(`land: ${label} failed${undo()}; ${state}`); process.exit(1); }
};

const here = git(["rev-parse", "--show-toplevel"]);
let dir;
try {
  dir = execFileSync(process.execPath, [`${here}/scripts/worktree.mjs`, branch, "--reuse"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).slice(0, -1);
} catch (error) {
  process.exit(error.status ?? 1);
}
const main = git(["worktree", "list", "--porcelain", "-z"]).split("\0")[0].slice("worktree ".length);
for (const name of [branch, "main"]) {
  if (git(["tag", "--list", name], main)) { console.error(`land: a tag named ${name} would stand in for the branch, and the land could push the wrong commit; rename the tag; nothing changed`); process.exit(1); }
}
const UNFINISHED = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "sequencer"];
const unfinished = (cwd) => {
  const paths = git(["rev-parse", ...UNFINISHED.flatMap((f) => ["--git-path", f])], cwd).split("\n");
  return UNFINISHED.find((f, i) => existsSync(resolve(cwd, paths[i])));
};
const stopIfUnfinished = (where, cwd) => {
  const state = unfinished(cwd);
  if (state) { console.error(`land: the ${where} (${cwd}) has an unfinished ${state}; finish or abort it; nothing landed`); process.exit(1); }
};
for (const [where, cwd, name] of [["branch", dir, branch], ["main checkout", main, "main"]]) {
  stopIfUnfinished(where, cwd);
  const on = git(["branch", "--show-current"], cwd);
  if (on !== name) { console.error(`land: the ${where} (${cwd}) is on ${on || "no branch"}, not ${name}; nothing changed`); process.exit(1); }
  if (git(["status", "--porcelain", "--untracked-files=no"], cwd)) { console.error(`land: uncommitted changes in the ${where} (${cwd})`); process.exit(1); }
}
const strays = git(["ls-files", "--others", "--exclude-standard"], dir);
if (strays) { console.error(`land: untracked files in the branch (${dir}); the check would pass on what main won't get. Commit or move them; nothing changed:\n${strays}`); process.exit(1); }

const changedSince = (base) => git(["diff", "--name-only", "--no-renames", `${base}...${branch}`], dir).split("\n").filter(Boolean);
const touched = changedSince("main");
const only = (pattern) => (files) => files.length > 0 && files.every((f) => pattern.test(f));
const isText = only(/^docs\/|^[A-Z]+\.md$/);
const noAppEffect = only(/^docs\/|^[A-Z]+\.md$|^scripts\/arms\.mjs$/);
const head = git(["rev-parse", branch], dir);
const samePatch = (sha) => {
  try {
    const bases = git(["merge-base", "--all", "main", branch], dir).split("\n");
    if (bases.length !== 1) return false;
    const [base] = bases;
    const tree = git(["rev-parse", `${branch}^{tree}`], dir);
    return tree !== git(["rev-parse", `${base}^{tree}`], dir) && git(["merge-tree", "--write-tree", sha, base], dir) === tree;
  } catch { return false; }
};
const reviewPassed = Boolean(reviewed && /^[0-9a-f]{7,40}$/.test(reviewed) && (head.startsWith(reviewed) || samePatch(reviewed)));
if (!isText(touched) && !reviewPassed) {
  console.error(`land: ${branch} is at ${head.slice(0, 10)}; pass --reviewed <the sha the reviewer passed>. A head that moved after review needs a delta review first`);
  process.exit(1);
}

const landMark = `${main}/.git/land.pid`;
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const holder = existsSync(landMark) ? Number(readFileSync(landMark, "utf8")) : 0;
if (holder && isAlive(holder)) { console.error(`land: another land is running (pid ${holder}, ${landMark}); nothing changed`); process.exit(1); }
writeFileSync(landMark, String(process.pid));
process.on("exit", () => rmSync(landMark, { force: true }));

const abortRebase = (cwd, name, original) => () => {
  if (!["rebase-merge", "rebase-apply"].includes(unfinished(cwd))) return "";
  const conflicts = git(["diff", "--name-only", "--diff-filter=U"], cwd).replaceAll("\n", ", ");
  const files = conflicts ? ` on ${conflicts}` : "";
  try {
    git(["rebase", "--abort"], cwd);
    return `${files}; rebase aborted, ${name} is back at ${original.slice(0, 10)}`;
  } catch {
    return `${files}; could not abort the rebase in ${cwd}`;
  }
};
step("bring main up to origin", "git", ["pull", "--rebase", "-q", "origin", "main"], main, abortRebase(main, "main", git(["rev-parse", "HEAD"], main)));
step("fetch staging", "git", ["fetch", "-q", "origin", "staging"], main);
const within = (a, b) => { try { git(["merge-base", "--is-ancestor", a, b], main); return true; } catch { return false; } };
const split = !within("origin/staging", "origin/main") && !within("origin/main", "origin/staging");
const base = split || within("origin/staging", "origin/main") ? "origin/main" : "origin/staging";
const unreviewedRisky = git(["log", "-z", "--no-merges", "-i", "--basic-regexp", "--grep=^ *Trial: *unreviewed", "--format=", "--name-only", "--no-renames", `${base}..${branch}`], dir).split(/[\0\n]/).find((f) => RISKY.test(f));
if (unreviewedRisky) {
  console.error(`land: ${unreviewedRisky} is on the risky list, and a commit marked Trial: unreviewed changes it. Get one fresh review, take the mark off the commit, and land with --reviewed <the sha the reviewer passed> (docs/decisions/0044); nothing landed; main is untouched`);
  process.exit(1);
}
if (git(["rev-parse", branch], dir) !== head) { console.error(`land: ${branch} moved before the rebase; nothing landed; main is untouched`); process.exit(1); }
stopIfUnfinished("branch", dir);
step(`rebase onto ${base.slice(7)}`, "git", ["rebase", "-q", "--rebase-merges", base], dir, abortRebase(dir, branch, head));
if (!isText(changedSince(base)) && !reviewPassed) {
  git(["reset", "-q", "--keep", head], dir);
  console.error(`land: ${branch} would send more than docs: it carries commits local main holds and ${base} does not. Pass --reviewed <the sha the reviewer passed>; ${branch} is back at ${head.slice(0, 10)}; nothing landed; main is untouched`);
  process.exit(1);
}
const abortMerge = () => {
  try { git(["merge", "--abort"], dir); } catch {}
  try { git(["reset", "-q", "--keep", head], dir); return `; main and staging each hold a commit that clashes with the other, so no land can pass until the lead merges main into staging by hand; ${branch} is back at ${head.slice(0, 10)}`; }
  catch { return `; ${branch} could not be put back`; }
};
if (split) step("merge what staging holds and main lacks", "git", ["merge", "-q", "--no-edit", "origin/staging"], dir, abortMerge);
const PICTURES = ["docs/img/roadmap.svg", "docs/img/journeys.svg", "docs/img/milestones-light.svg", "docs/img/milestones-dark.svg"];
const hasRoadmap = existsSync(resolve(dir, "scripts/roadmap.mjs"));
if (hasRoadmap) {
  console.error("land: redraw the roadmap");
  try {
    execFileSync("node", ["scripts/roadmap.mjs"], { cwd: dir, stdio: ["ignore", 2, 2], timeout: 600_000 });
    if (git(["status", "--porcelain", "--", ...PICTURES], dir)) { git(["add", "--", ...PICTURES], dir); git(["commit", "-qm", "Roadmap: redraw from the Barkpark board"], dir); }
  } catch {
    for (const undo of [["reset", "-q", "--", ...PICTURES], ["checkout", "-q", "--", ...PICTURES], ["clean", "-qf", "--", ...PICTURES]]) { try { git(undo, dir); } catch {} }
    console.error("land: the roadmap was not redrawn; the land goes on without it");
  }
}
const rebased = git(["rev-parse", branch], dir);
const putBack = () => {
  try {
    const untouched = git(["rev-parse", "--abbrev-ref", "HEAD"], dir) === branch && git(["rev-parse", branch], dir) === rebased && !git(["status", "--porcelain", "--untracked-files=no"], dir);
    if (!untouched) return `; ${dir} changed during the land, so it stays as it is and ${branch} was not put back`;
    git(["reset", "-q", "--keep", head], dir);
    return `; ${branch} is back at ${head.slice(0, 10)}`;
  } catch { return `; ${branch} could not be put back and stays at ${rebased.slice(0, 10)}`; }
};
if (existsSync(resolve(dir, "pnpm-lock.yaml"))) step("install what main now locks", "pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], dir, putBack);
step("npm run check", "npm", ["run", "check"], dir, putBack);
const landing = changedSince(base);
const suites = [
  ["script tests", /^(scripts|\.github)\//, "npm", ["run", "test:scripts"]],
  ["app tests", /^app\//, "pnpm", ["--filter", "@barkever/app", "test"]],
  ["mac tests", /^mac\//, "pnpm", ["--filter", "@barkever/mac", "test"]],
];
const known = /^docs\/|^[A-Z]+\.md$|^(scripts|\.github|app|mac)\//;
const everything = landing.some((f) => !known.test(f));
if (noAppEffect(landing)) step("no app effect: secret scan", "node", ["scripts/scan-outgoing.mjs"], dir, putBack);
else {
  for (const [label, covers, cmd, args] of suites) if (everything || landing.some((f) => covers.test(f))) step(label, cmd, args, dir, putBack);
  step("secret scan", "node", ["scripts/scan-outgoing.mjs"], dir, putBack);
}
const moved = () => { try { return git(["rev-parse", "--abbrev-ref", "HEAD"], dir) !== branch || git(["rev-parse", branch], dir) !== rebased || git(["status", "--porcelain", "--untracked-files=no"], dir) !== ""; } catch { return true; } };
if (moved()) { console.error(`land: ${dir} moved during the land, so the checks did not cover what is there now; it stays as it is; nothing landed; main is untouched`); process.exit(1); }
step("push staging", "git", ["push", "-q", "origin", `${rebased}:refs/heads/staging`], dir, putBack, "origin is untouched");
console.log(`landed ${branch} on staging at ${rebased.slice(0, 7)}; ci checks it, then the bot moves main`);
if (hasRoadmap) {
  try { execFileSync("node", ["scripts/roadmap.mjs", "--sync"], { cwd: dir, stdio: "inherit", timeout: 600_000 }); }
  catch { console.error("land: the land is done, but GitHub's milestones did not refresh; run node scripts/roadmap.mjs --sync"); }
}
