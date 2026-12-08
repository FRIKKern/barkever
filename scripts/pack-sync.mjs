#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CONFORMANCE_FAILED, COPIED, REPORT, compare, rowsMoved, selfCheck, sourceDir, sourceNote, sourcePack } from "./pack.mjs";
import { PACK_DIR } from "./pack-door.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { commit: { type: "string" } } });
if (positionals.length !== 1) {
  console.error("usage: node scripts/pack-sync.mjs <barkpark checkout> [--commit <sha>]");
  process.exit(2);
}
const fail = (message, code = 1) => {
  console.error(`pack-sync: ${message}`);
  process.exit(code);
};

const root = fileURLToPath(new URL("..", import.meta.url));
const src = sourceDir(positionals[0]);
const source = sourcePack(src);
if (source.errors.length) fail(`Barkpark's pack at ${src} is at odds with its own stamp, nothing copied:\n${source.errors.join("\n")}`);
const commit = values.commit ?? execFileSync("git", ["-C", positionals[0], "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) fail(`not a full commit sha: ${commit}`);

const pack = join(root, PACK_DIR);
rmSync(pack, { recursive: true, force: true });
mkdirSync(join(pack, "goldens/blocks"), { recursive: true });
for (const f of Object.keys(source.files)) cpSync(join(src, COPIED[f] ?? f), join(pack, f));
writeFileSync(join(pack, "SOURCE.md"), sourceNote(commit, source.files));
const left = [...selfCheck(root), ...compare(root, src)];
if (left.length) fail(`the copy does not match its source:\n${left.join("\n")}`);

const reportPath = join(root, REPORT);
const before = existsSync(reportPath) ? readFileSync(reportPath) : undefined;
const run = spawnSync("pnpm", ["--filter", "@barkever/app", "exec", "tsx", "scripts/conformance.tsx"], {
  cwd: root, env: { ...process.env, CONFORMANCE_PACK: join(pack, "goldens"), CONFORMANCE_WRITE: "1" }, encoding: "utf8",
});
process.stderr.write(`${run.stdout ?? ""}${run.stderr ?? ""}`);
if (run.error) console.error(run.error.message);
const restoreReport = () => before ? writeFileSync(reportPath, before) : rmSync(reportPath, { force: true });
const conformanceFailed = (message) => { restoreReport(); fail(message, CONFORMANCE_FAILED); };
if (run.error || run.status !== 0) conformanceFailed("conformance did not run on the new pack (see above)");
let report;
try { report = JSON.parse(readFileSync(reportPath, "utf8")); }
catch { conformanceFailed("conformance did not write a readable report"); }
if (report?.pack_stamp !== source.files["goldens/stamp.json"] || !Array.isArray(report.rows)) {
  conformanceFailed("conformance report does not match the new pack");
}
const moved = before ? rowsMoved(JSON.parse(before), report) : [];
if (moved.length) writeFileSync(reportPath, before);
for (const m of moved) {
  console.error(m.line);
  console.log(`moved: ${m.type}`);
}
console.error(`pack-sync: ${PACK_DIR} is Barkpark ${commit.slice(0, 12)}; ${moved.length ? `${moved.length} conformance rows moved, ${REPORT} kept as it was` : `no conformance row moved, ${REPORT} takes the new stamp`}`);
