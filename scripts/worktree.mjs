#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const reuse = args.includes("--reuse");
const name = args.find((a) => a !== "--reuse");
const ref = `refs/heads/${name}`;
if (!name || name.startsWith("-") || name === "HEAD" || args.length !== (reuse ? 2 : 1) ||
    spawnSync("git", ["check-ref-format", ref], { stdio: "ignore" }).status !== 0) {
  console.error("usage: node scripts/worktree.mjs <branch> [--reuse]");
  process.exit(2);
}

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const trees = git(["worktree", "list", "--porcelain", "-z"]).split("\0\0").map((b) => ({
  dir: b.split("\0")[0].slice("worktree ".length),
  ref: b.split("\0").find((row) => row.startsWith("branch "))?.slice("branch ".length),
}));
const main = trees[0].dir;
const registered = trees.find((t) => t.ref === ref);
const dir = registered?.dir ?? resolve(main, "..", "barkever-wt", name);

const commonDir = (cwd) => { try { return git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd); } catch { return null; } };
if (existsSync(dir) && commonDir(dir) !== commonDir(main)) { console.error(`worktree: ${dir} is not a worktree of this repo; move it away first`); process.exit(1); }
if (existsSync(dir)) {
  if (!registered || git(["branch", "--show-current"], dir) !== name) {
    const rebase = ["rebase-merge", "rebase-apply"].find((state) => existsSync(git(["rev-parse", "--path-format=absolute", "--git-path", state], dir)));
    if (rebase) { console.error(`worktree: the branch (${dir}) has an unfinished ${rebase}`); process.exit(1); }
    console.error(`worktree: ${dir} is not checked out on ${name}`);
    process.exit(1);
  }
  const changes = git(["status", "--porcelain"], dir);
  if (changes && !reuse) { console.error(`worktree: ${dir} already exists with uncommitted changes, maybe another lane's. Pick another name, or pass --reuse if they are yours:\n${changes}`); process.exit(1); }
  console.error(`worktree: reusing ${dir}`);
} else {
  const known = git(["branch", "--list", "--", name], main);
  execFileSync("git", ["worktree", "add", "-q", ...(known ? [] : ["-b", name]), "--", dir, known ? name : "refs/heads/main"], { cwd: main, stdio: ["ignore", 2, 2] });
}
if (!existsSync(resolve(dir, "node_modules"))) execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--silent"], { cwd: dir, stdio: ["ignore", 2, 2] });
const env = resolve(dir, "app/.env.local");
if (!existsSync(env) && existsSync(resolve(main, "app/.env.local"))) symlinkSync(resolve(main, "app/.env.local"), env);
console.log(dir);
