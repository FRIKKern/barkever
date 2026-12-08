import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanup } from "./test-cleanup.mjs";

const merge = fileURLToPath(new URL("merge-pr.mjs", import.meta.url));
const top = mkdtempSync(join(tmpdir(), "merge-pr-"));
cleanup([top]);
const head = "c".repeat(40);
const green = { name: "required", bucket: "pass" };
const red = { name: "integration", bucket: "fail" };
writeFileSync(join(top, "ps"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
writeFileSync(join(top, "gh"), `#!${process.execPath}
const { readFileSync, appendFileSync, existsSync, writeFileSync } = require("node:fs");
const [cmd, verb, ...args] = process.argv.slice(2);
const path = process.env.MERGE_WORLD;
const world = JSON.parse(readFileSync(path, "utf8"));
if (cmd === "auth" && verb === "token") console.log("synthetic-token");
else if (cmd === "api" && verb.includes("required_status_checks")) console.log("required");
else if (cmd === "api" && verb.includes("/check-runs")) console.log(JSON.stringify(world.mainFailures));
else if (cmd === "run" && verb === "list") console.log("[]");
else if (cmd === "pr" && verb === "view") {
  if (args.includes("headRefOid")) console.log(world.head);
  else console.log(JSON.stringify({ state: "MERGED", mergeCommit: { oid: world.head } }));
} else if (cmd === "pr" && verb === "checks") {
  const next = existsSync(path + ".read") && world.next;
  writeFileSync(path + ".read", "");
  console.log(JSON.stringify(next || world.checks));
  process.exit(next ? world.nextStatus : world.status);
} else if (cmd === "pr" && verb === "merge") {
  appendFileSync(path + ".merged", args.join(" "));
} else process.exit(99);
`, { mode: 0o755 });

function run(changes, ...flags) {
  const world = join(mkdtempSync(join(top, "case-")), "world.json");
  writeFileSync(world, JSON.stringify({ head, mainFailures: [], checks: [green], status: 0, ...changes }));
  const env = { ...process.env, PATH: `${top}:${process.env.PATH}`, MERGE_WORLD: world };
  const r = spawnSync(process.execPath, [merge, "42", head.slice(0, 7), ...flags], { env, encoding: "utf8", timeout: 30_000 });
  assert.ifError(r.error);
  return { ...r, merged: existsSync(world + ".merged") ? readFileSync(world + ".merged", "utf8") : "" };
}

test("merge uses the reviewed head when all checks pass", () => {
  const r = run({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.merged, new RegExp(`--match-head-commit ${head}$`));
});

test("merge refuses malformed flags and a known-red check that is green on main", () => {
  for (const flags of [["--known-red"], ["--known-red="], ["--fix-main"]]) {
    const r = run({}, ...flags);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.merged, "");
  }
  const r = run({ checks: [green, red], status: 1 }, "--known-red", red.name);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /already red on main/);
  assert.equal(r.merged, "");
});

test("an already red non-required check can be waived, with GitHub's failing-check exit status", () => {
  const r = run({ checks: [green, red], status: 1, mainFailures: [red.name] }, "--known-red", red.name);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.merged);
});

test("partial or unfamiliar check output cannot authorize a merge", () => {
  for (const changes of [{ status: 1 }, { status: 2 }, { checks: [green, { ...red, bucket: "unknown" }] }]) {
    const r = run(changes);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /could not read PR checks/);
    assert.equal(r.merged, "");
  }
});

test("a check that turns red before the merge blocks it", () => {
  const r = run({ next: [green, red], nextStatus: 1 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /blocking: integration/);
  assert.equal(r.merged, "");
});
