import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DATA_SECRETS, keyProblems, keyReasons, load, repo } from "./workflow-keys.mjs";

const here = repo();
const withFile = (name, text) => ({ ...here.files, [name]: text });

test("every job in the repo holds no write power, or is pinned with every file it runs", () => {
  assert.deepEqual(keyProblems(here.files, here.pins, here.read), []);
  assert.deepEqual(here.pins.jobs.map((p) => p.job).sort(), ["promote.yml promote", "release.yml sign", "sync-pack.yml act"]);
});

const SIGNING = ["APPLE_TEAM_ID", "MACOS_CERT_P12_BASE64", "MACOS_CERT_PASSWORD", "ASC_KEY_P8_BASE64", "ASC_KEY_ID", "ASC_ISSUER_ID", "APPLE_ID", "APPLE_APP_PASSWORD"];
const ON_MAIN = "github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'";
const VERIFY = "node mac/scripts/release-source.mjs";

function signingReaders(files) {
  return Object.entries(files).flatMap(([file, text]) => {
    const workflow = load(text);
    return Object.entries(workflow.jobs ?? {})
      .filter(([, job]) => {
        const reads = keyReasons(workflow, job).filter((why) => why.startsWith("reads secret ")).map((why) => why.slice("reads secret ".length));
        const named = JSON.stringify({ job, env: workflow.env ?? null });
        return reads.some((name) => name === "?" || SIGNING.includes(name)) || job?.secrets === "inherit" || SIGNING.some((name) => named.includes(name));
      })
      .map(([name]) => `${file} ${name}`);
  }).sort();
}

test("only the release sign job names a signing secret, and it deploys to the release environment from a dispatch on main", () => {
  assert.deepEqual(signingReaders(here.files), ["release.yml sign"]);
  const release = load(here.files["release.yml"]);
  assert.deepEqual(release.permissions, { contents: "read" });
  assert.deepEqual(Object.keys(release.on).sort(), ["pull_request", "workflow_dispatch"]);
  assert.equal(release.on.pull_request, null);
  assert.deepEqual(release.on.workflow_dispatch.inputs.tag, { description: "Release tag on main, like v1.2.3", required: true, type: "string" });
  assert.deepEqual(Object.keys(release.jobs), ["changes", "unsigned", "release-gate", "verify", "sign"]);
  const { changes, unsigned, "release-gate": gate, verify, sign } = release.jobs;
  assert.equal(sign.environment, "release");
  assert.equal(sign.if, ON_MAIN);
  assert.equal(sign.needs, "verify");
  assert.deepEqual(sign.permissions, { contents: "read" });
  assert.deepEqual(keyReasons(release, sign).map((why) => why.replace(/^reads secret /, "")).sort(), [...SIGNING].sort());
  assert.equal(changes.if, "github.event_name == 'pull_request'");
  assert.equal(unsigned.needs, "changes");
  assert.equal(unsigned.if, "github.event_name == 'pull_request' && needs.changes.outputs.watched == 'true'");
  assert.deepEqual(gate.needs, ["changes", "unsigned"]);
  assert.equal(gate.if, "always() && github.event_name == 'pull_request'");
  assert.deepEqual(gate.permissions, {});
  assert.deepEqual([changes, unsigned, gate].map((job) => job["runs-on"]), ["ubuntu-latest", "macos-latest", "ubuntu-latest"]);
  for (const job of [changes, unsigned, gate, verify]) {
    assert.equal("environment" in job, false);
    assert.deepEqual(keyReasons(release, job), []);
  }
});

const gitIn = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();

function releaseDiff(files, base) {
  const dir = mkdtempSync(join(tmpdir(), "barkever-release-diff-"));
  try {
    gitIn(dir, "init", "-q");
    for (const path of [".github/workflows/release.yml", "mac/entitlements.plist", "mac/scripts/signing.mjs", "mac/scripts/rehearse.mjs", "README.md"]) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), "a\n");
    }
    gitIn(dir, "add", "-A");
    gitIn(dir, "commit", "-qm", "base");
    const sha = gitIn(dir, "rev-parse", "HEAD");
    for (const [path, text] of Object.entries(files)) {
      if (text === null) rmSync(join(dir, path));
      else if (typeof text === "object") gitIn(dir, "mv", path, text.to);
      else {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
    }
    gitIn(dir, "add", "-A");
    gitIn(dir, "commit", "-qm", "head", "--allow-empty");
    const { steps } = load(here.files["release.yml"]).jobs.changes;
    const step = steps.find((s) => s.id === "diff");
    const out = join(dir, ".out");
    const summary = join(dir, ".summary");
    writeFileSync(out, "");
    writeFileSync(summary, "");
    const log = execFileSync("bash", ["-c", step.run], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, BASE: base ?? sha, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary } });
    return { watched: readFileSync(out, "utf8"), summary: readFileSync(summary, "utf8"), log };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("release-gate runs the unsigned build for a watched path, a deletion or rename of one, or an unknown base, and skips it otherwise", () => {
  for (const files of [
    { ".github/workflows/release.yml": "b\n" },
    { "mac/entitlements.ad-hoc.plist": "b\n" },
    { "mac/scripts/build.mjs": "b\n" },
    { "mac/scripts/release-gate.test.mjs": "b\n" },
    { "mac/scripts/release-source.mjs": "b\n" },
    { "mac/scripts/signature.mjs": "b\n" },
    { "mac/scripts/signing.mjs": null },
    { "mac/scripts/signing.mjs": { to: "mac/scripts/keys.mjs" } },
  ]) {
    const run = releaseDiff(files);
    assert.equal(run.watched, "watched=true\n", JSON.stringify(files));
    assert.match(run.summary, /^release-gate: the unsigned build runs for\n- /, JSON.stringify(files));
  }
  for (const files of [{}, { "README.md": "b\n" }, { "mac/scripts/rehearse.mjs": "b\n" }, { "mac/scripts/x/build.mjs": "b\n" }, { "docs/mac/scripts/build.mjs": "b\n" }, { ".github/workflows/release.yml.bak": "b\n" }, { ".github/workflows/ci.yml": "b\n" }]) {
    const run = releaseDiff(files);
    assert.equal(run.watched, "watched=false\n", JSON.stringify(files));
    assert.equal(run.summary, "release-gate: nothing relevant changed, so the unsigned build is skipped\n");
    assert.equal(run.log, run.summary);
  }
  assert.equal(releaseDiff({ "README.md": "b\n" }, "f".repeat(40)).watched, "watched=true\n");
});

function verdict(changes, watched, unsigned) {
  const dir = mkdtempSync(join(tmpdir(), "barkever-release-verdict-"));
  try {
    const summary = join(dir, "summary");
    writeFileSync(summary, "");
    const [step] = load(here.files["release.yml"]).jobs["release-gate"].steps;
    const r = spawnSync("bash", ["-c", step.run], { encoding: "utf8", env: { PATH: process.env.PATH, CHANGES: changes, WATCHED: watched, UNSIGNED: unsigned, GITHUB_STEP_SUMMARY: summary } });
    return { code: r.status, summary: readFileSync(summary, "utf8"), log: r.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("release-gate passes only when nothing relevant changed or the unsigned build passed", () => {
  const skip = verdict("success", "false", "skipped");
  assert.equal(skip.code, 0);
  assert.equal(skip.summary, "release-gate: nothing relevant changed, so the unsigned build did not run\n");
  assert.match(skip.log, /nothing relevant changed/);
  assert.equal(verdict("success", "true", "success").code, 0);
  for (const args of [["failure", "", "skipped"], ["cancelled", "", "skipped"], ["skipped", "", "skipped"], ["success", "true", "failure"], ["success", "true", "cancelled"], ["success", "true", "skipped"], ["success", "false", "success"], ["success", "", "skipped"], ["success", "false", "failure"]])
    assert.equal(verdict(...args).code, 1, JSON.stringify(args));
});

test("no tag push reaches the release workflow, and nothing but a dispatch on main can name a secret", () => {
  for (const [file, text] of Object.entries(here.files)) {
    const workflow = load(text);
    const on = typeof workflow.on === "string" ? { [workflow.on]: null } : Array.isArray(workflow.on) ? Object.fromEntries(workflow.on.map((e) => [e, null])) : workflow.on;
    if (file === "release.yml") assert.equal("push" in on, false);
    for (const [name, job] of Object.entries(workflow.jobs)) {
      if (!signingReaders({ [file]: text }).includes(`${file} ${name}`)) continue;
      assert.equal(job.if, ON_MAIN, `${file} ${name}`);
      assert.equal(job.environment, "release", `${file} ${name}`);
    }
  }
});

test("verify runs main's own check without secrets, and sign builds exactly the SHA verify proved", () => {
  const { verify, sign } = load(here.files["release.yml"]).jobs;
  assert.equal(verify.if, ON_MAIN);
  assert.deepEqual(verify.permissions, { contents: "read", actions: "read" });
  assert.equal(verify.steps[0].with["fetch-depth"], 0);
  assert.equal("ref" in verify.steps[0].with, false);
  const check = verify.steps.find((step) => step.run === VERIFY);
  assert.deepEqual(check.env, { GH_TOKEN: "${{ github.token }}", TAG: "${{ inputs.tag }}" });
  assert.equal(verify.outputs.sha, `\${{ steps.${check.id}.outputs.sha }}`);
  assert.match(sign.steps[0].uses, /^actions\/checkout@/);
  assert.deepEqual(sign.steps[0].with, { ref: "${{ needs.verify.outputs.sha }}", "persist-credentials": false });
  assert.equal(sign.steps.some((step) => step.with && "cache" in step.with), false);
  const setupNode = sign.steps.filter((step) => /^actions\/setup-node@/.test(step.uses ?? ""));
  assert.equal(setupNode.length, 1);
  assert.equal(setupNode[0].with["package-manager-cache"], false);
  const gate = sign.steps.find((step) => step.id === "gate");
  assert.deepEqual(gate.env, Object.fromEntries(SIGNING.map((name) => [`HAS_${name}`, `\${{ secrets.${name} != '' }}`])));
  assert.equal(gate.run, "node mac/scripts/release-gate.mjs");
});

test("a pull request job that reaches a signing secret any way is caught", () => {
  const pr = (body) => withFile("pr.yml", `on: pull_request\npermissions:\n  contents: read\njobs:\n  leak:\n    runs-on: macos-latest\n${body}`);
  for (const body of [
    "    steps:\n      - env: { K: '${{ secrets.ASC_KEY_P8_BASE64 }}' }\n        run: echo\n",
    "    steps:\n      - env: { K: \"${{ secrets['MACOS_CERT_PASSWORD'] }}\" }\n        run: echo\n",
    "    steps:\n      - env: { K: '${{ toJSON(secrets) }}' }\n        run: echo\n",
    "    steps:\n      - run: echo \"$APPLE_ID\"\n",
  ]) assert.deepEqual(signingReaders(pr(body)), ["pr.yml leak", "release.yml sign"], body);
  const inherit = withFile("pr.yml", "on: pull_request\njobs:\n  leak:\n    uses: ./.github/workflows/release.yml\n    secrets: inherit\n");
  assert.deepEqual(signingReaders(inherit), ["pr.yml leak", "release.yml sign"]);
});

test("in sync-pack only act may write, it runs no schedule, and every checkout keeps no credentials", () => {
  const sync = load(here.files["sync-pack.yml"]);
  assert.deepEqual(Object.keys(sync.on), ["workflow_dispatch"]);
  assert.deepEqual(Object.entries(sync.jobs).map(([name, job]) => [name, keyReasons(sync, job).length > 0]), [["plan", false], ["act", true]]);
  assert.deepEqual(sync.jobs.act.permissions, { contents: "write", actions: "write", issues: "write" });
  for (const job of Object.values(sync.jobs)) for (const step of job.steps) if (/^actions\/checkout@/.test(step.uses ?? "")) assert.equal(step.with["persist-credentials"], false);
});

test("a job that may write and is not pinned fails, however its power comes", () => {
  const job = (body) => `on: push\npermissions:\n  contents: read\njobs:\n  sneak:\n    runs-on: ubuntu-latest\n${body}`;
  for (const [body, why] of [
    ["    permissions:\n      contents: write\n    steps:\n      - run: git push\n", /its token may write/],
    ["    permissions: write-all\n    steps:\n      - run: echo\n", /its token may write/],
    ["    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n      - run: git push\n", /checks out without persist-credentials: false/],
    ["    steps:\n      - env: { K: '${{ secrets.DEPLOY_KEY }}' }\n        run: echo\n", /reads secret DEPLOY_KEY/],
    ["    uses: someone/else/.github/workflows/x.yml@main\n", /calls someone/],
  ]) {
    const problems = keyProblems(withFile("sneak.yml", job(body)), here.pins, here.read);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0], /^sneak\.yml sneak: holds a key \(.*\) and is not pinned/);
    assert.match(problems[0], why);
  }
});

test("a pinned job fails on an action not named by a full commit SHA, a changed byte in it, or in a file it runs", () => {
  const sync = here.files["sync-pack.yml"];
  const tag = sync.replace("actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093\n        with:\n          name: plan\n          path: ${{ runner.temp }}/plan\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with:\n          persist-credentials: false\n      - id: door", "actions/download-artifact@v4\n        with:\n          name: plan\n          path: ${{ runner.temp }}/plan\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with:\n          persist-credentials: false\n      - id: door");
  assert.notEqual(tag, sync);
  assert.ok(keyProblems(withFile("sync-pack.yml", tag), here.pins, here.read).includes("sync-pack.yml act: uses actions/download-artifact@v4, not a full commit SHA"));
  const step = sync.replace("run: bash scripts/sync-act.sh", "run: bash scripts/sync-act.sh; git push");
  assert.notEqual(step, sync);
  assert.match(keyProblems(withFile("sync-pack.yml", step), here.pins, here.read).join("\n"), /^sync-pack\.yml act: changed since its pin/m);
  const read = (path) => (path === "scripts/act-token.sh" ? Buffer.concat([here.read(path), Buffer.from(" ")]) : here.read(path));
  const problems = keyProblems(here.files, here.pins, read);
  assert.deepEqual(problems.map((p) => p.replace(/ \(now [0-9a-f]{64}\)$/, "")), ["sync-pack.yml act: scripts/act-token.sh changed since its pin"]);
});

test("the same YAML written another way keeps its pin; a comment changes nothing", () => {
  const sync = here.files["sync-pack.yml"];
  const restyled = `# a note\n${sync.replace("permissions:\n      contents: write\n      actions: write\n      issues: write\n", "permissions: { contents: write, actions: write, issues: write }\n")}`;
  assert.notEqual(restyled, sync);
  assert.deepEqual(keyProblems(withFile("sync-pack.yml", restyled), here.pins, here.read), []);
});

const E2E = Object.keys(DATA_SECRETS);
const GATE = "${{ github.repository == 'FRIKKern/barkever' && github.ref == 'refs/heads/main' }}";
const e2eReaders = (files) =>
  Object.entries(files).flatMap(([file, text]) => {
    const workflow = load(text);
    return Object.entries(workflow.jobs ?? {})
      .filter(([, job]) => job?.secrets === "inherit" || E2E.some((name) => JSON.stringify({ job, env: workflow.env ?? null }).includes(name)) || keyReasons(workflow, job).includes("reads secret ?"))
      .map(([name]) => `${file} ${name}`);
  }).sort();
const fromMain = (github) => Function("github", `return ${GATE.slice(3, -2).replaceAll("==", "===")}`)(github);

test("only ci's e2e, j10 and the mac-bridge workflow's mac-bridge jobs name an e2e credential, and they reach them through the environment the gate names", () => {
  assert.deepEqual(e2eReaders(here.files), ["ci.yml e2e", "j10.yml j10", "mac-bridge.yml mac-bridge"]);
  const ci = load(here.files["ci.yml"]);
  const { "e2e-gate": gate, e2e } = ci.jobs;
  assert.equal(e2e.environment, "${{ needs.e2e-gate.outputs.environment }}");
  assert.equal(e2e.needs, "e2e-gate");
  assert.equal(e2e.if, "needs.e2e-gate.outputs.run == 'true'");
  assert.deepEqual(e2e.permissions, { contents: "read" });
  assert.deepEqual(e2e.concurrency, { group: "${{ github.event.pull_request.number && format('e2e-pr-{0}', github.event.pull_request.number) || 'e2e-main' }}", "cancel-in-progress": false });
  assert.deepEqual(ci.concurrency, { group: "ci-${{ github.event.pull_request.number || format('{0}-{1}', github.ref, github.sha) }}", "cancel-in-progress": "${{ github.ref != 'refs/heads/main' }}" });
  assert.doesNotMatch(here.files["ci.yml"], /ref_name/);
  assert.deepEqual(e2e.env, { BARKPARK_URL: "https://guerrilla.barkpark.cloud", BARKPARK_WORKSPACE: "barkever-test", BARKPARK_PROJECT: "default" });
  assert.deepEqual(keyReasons(ci, e2e), []);
  assert.equal(e2e.steps.some((step) => step.with && "cache" in step.with), false);
  assert.equal(JSON.stringify(gate).includes("secrets"), false);
});

const PR_GATE = "${{ vars.E2E_ON_PRS == 'true' && github.repository == 'FRIKKern/barkever' && github.event.pull_request.head.repo.full_name == 'FRIKKern/barkever' }}";
const fromPr = (vars, github) => Function("vars", "github", `return ${PR_GATE.slice(3, -2).replaceAll("==", "===").replaceAll("github.event.pull_request.head", "github.event?.pull_request?.head")}`)(vars, github);

function gate(changes, env) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-gate-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", dir, ...args], { stdio: "pipe" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "base");
    for (const path of changes) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), "x");
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "pr");
    const [output, summary] = [join(dir, ".out"), join(dir, ".summary")];
    writeFileSync(output, "");
    writeFileSync(summary, "");
    const [step] = load(here.files["ci.yml"]).jobs["e2e-gate"].steps.filter((s) => s.id === "gate");
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run], { cwd: dir, env: { PATH: process.env.PATH, REF: "refs/pull/7/merge", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return { out: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a pull request reaches e2e only from this repo, only once vars.E2E_ON_PRS is true, and only in the e2e-pr environment; main keeps the e2e environment", () => {
  const ci = load(here.files["ci.yml"]);
  assert.deepEqual(Object.keys(ci.on), ["push", "pull_request", "workflow_dispatch", "schedule"]);
  assert.equal(ci.on.pull_request, null, "a plain pull_request trigger: forks get no secrets, and pull_request_target never appears");
  assert.deepEqual(ci.on.push, { branches: ["main", "staging"] });
  assert.deepEqual(ci.on.schedule, [{ cron: "17 2 * * *" }]);
  const steps = ci.jobs["e2e-gate"].steps;
  const step = steps.find((s) => s.id === "gate");
  assert.equal(steps.indexOf(step), steps.length - 1);
  assert.deepEqual(steps[0].with, { "fetch-depth": 2, "persist-credentials": false });
  assert.equal(ci.jobs["e2e-gate"].outputs.run, `\${{ steps.${step.id}.outputs.run }}`);
  assert.equal(ci.jobs["e2e-gate"].outputs.environment, `\${{ steps.${step.id}.outputs.environment }}`);
  assert.equal(step.env.FROM_MAIN, GATE);
  assert.equal(step.env.FROM_PR, PR_GATE);
  assert.equal(step.run.split("run=true").length, 3);
  assert.deepEqual([...step.run.matchAll(/environment=([\w-]+)/g)].map((m) => m[1]), ["e2e", "e2e-pr"]);
  const repository = "FRIKKern/barkever";
  assert.equal(fromMain({ repository, ref: "refs/heads/main" }), true);
  for (const github of [{ repository, ref: "refs/pull/12/merge" }, { repository, ref: "refs/heads/staging" }, { repository, ref: "refs/tags/v1.0.0" }, { repository: "someone/barkever", ref: "refs/heads/main" }])
    assert.equal(fromMain(github), false, JSON.stringify(github));
  const pr = (full_name) => ({ repository, ref: "refs/pull/12/merge", event: { pull_request: { head: { repo: { full_name } } } } });
  assert.equal(fromPr({ E2E_ON_PRS: "true" }, pr(repository)), true);
  assert.equal(fromPr({ E2E_ON_PRS: "true" }, pr("someone/barkever")), false, "a fork's pull request never reaches e2e-pr");
  assert.equal(fromPr({ E2E_ON_PRS: "true" }, { ...pr("someone/barkever"), repository: "someone/barkever" }), false, "a fork's own CI never opens the gate");
  assert.equal(fromPr({}, pr(repository)), false, "off until the variable is set");
  assert.equal(fromPr({ E2E_ON_PRS: "true" }, { repository, ref: "refs/heads/staging", event: {} }), false, "a push is not a pull request");
});

test("the gate's own script: main gets e2e, a pull request that touches the app gets e2e-pr, docs-only and mac-only pull requests skip with a summary line", () => {
  const runs = (out) => [/run=true/.test(out), out.match(/environment=(.*)/)?.[1]];
  assert.deepEqual(runs(gate([], { FROM_MAIN: "true", FROM_PR: "false" }).out), [true, "e2e"]);
  for (const changes of [["app/src/lib/model.ts"], ["pnpm-lock.yaml"], ["contracts/barkpark/note.json"], ["mac/src/ai/model-test-network.cjs"], ["docs/x.md", ".github/workflows/ci.yml"], ["scripts/no-browser.mjs"]])
    assert.deepEqual(runs(gate(changes, { FROM_MAIN: "false", FROM_PR: "true" }).out), [true, "e2e-pr"], changes.join(" "));
  for (const changes of [["docs/x.md"], ["README.md", "app/README.md"], ["mac/src/main.ts"], ["spikes/a.ts", "reference/b.txt"]]) {
    const r = gate(changes, { FROM_MAIN: "false", FROM_PR: "true" });
    assert.deepEqual(runs(r.out), [false, undefined], changes.join(" "));
    assert.match(r.summary, /^e2e skipped: this pull request changes only /);
  }
  const off = gate(["app/src/lib/model.ts"], { FROM_MAIN: "false", FROM_PR: "false" });
  assert.deepEqual(runs(off.out), [false, undefined]);
  assert.match(off.summary, /^e2e skipped: .*this run is on refs\/pull\/7\/merge$/m);
});

test("e2e fails on a missing secret, names a unique dataset, refuses unless production is refused, then deletes the dataset whatever happened", () => {
  const { steps } = load(here.files["ci.yml"]).jobs.e2e;
  const at = (run) => steps.findIndex((step) => step.run === run);
  const name = steps.findIndex((step) => /^echo "E2E_DATASET=e2e-\$\(date -u \+%Y%m%d%H%M%S\)-\$GITHUB_RUN_ID\$\(printf %02d "\$GITHUB_RUN_ATTEMPT"\)" \| tee -a "\$GITHUB_ENV"$/.test(step.run ?? ""));
  const has = steps.findIndex((step) => step.env && Object.keys(step.env).every((k) => k.startsWith("HAS_")));
  const guard = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/production-guard.ts");
  const suite = at("pnpm --filter @barkever/app e2e");
  const drop = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/drop-run.ts");
  assert.ok(has >= 0 && has < name && name < guard && guard < suite && suite < drop, JSON.stringify({ has, name, guard, suite, drop }));
  assert.deepEqual(steps[has].env, Object.fromEntries(E2E.map((n) => [`HAS_${n}`, `\${{ secrets.${n} != '' }}`])));
  assert.match(steps[has].run, /exit 1/);
  assert.equal(drop, steps.length - 1);
  const minutes = steps.map((step) => step["timeout-minutes"]);
  assert.ok(minutes.every((m) => Number.isInteger(m) && m > 0), JSON.stringify(minutes));
  assert.deepEqual([minutes[suite], minutes[drop]], [30, 10]);
  assert.ok(minutes.reduce((a, b) => a + b) <= load(here.files["ci.yml"]).jobs.e2e["timeout-minutes"], `${minutes.join(" + ")} > the job's timeout`);
  const secrets = (names) => Object.fromEntries(names.map((n) => [n, `\${{ secrets.${n} }}`]));
  assert.deepEqual(steps[guard].env, secrets(E2E));
  assert.equal(steps[guard]["working-directory"], "app");
  assert.equal("if" in steps[guard], false);
  assert.deepEqual(steps[suite].env, secrets(E2E));
  assert.equal("if" in steps[suite], false);
  assert.equal(steps[drop].if, "always() && env.E2E_DATASET != ''");
  assert.equal(steps[drop]["working-directory"], "app");
  assert.deepEqual(steps[drop].env, secrets(["BARKEVER_E2E_BARKPARK_TOKEN"]));
  assert.ok([...steps.slice(0, has), steps[name]].every((step) => !JSON.stringify(step).includes("secrets")));
});

test("mac-bridge runs the Mac Ask and AI Edit specs only nightly or on a dispatch from main, unsigned on hosted macos-15, then closes Electron and deletes its dataset whatever happened", () => {
  const ci = load(here.files["ci.yml"]);
  const text = here.files["mac-bridge.yml"];
  const bridge = load(text);
  assert.equal("mac-bridge" in ci.jobs, false, "mac-bridge lives in mac-bridge.yml, not ci.yml");
  assert.deepEqual(bridge.on, { schedule: [{ cron: "17 2 * * *" }], workflow_dispatch: null });
  assert.deepEqual(bridge.permissions, { contents: "read" });
  assert.deepEqual(Object.keys(bridge.jobs), ["e2e-gate", "mac-bridge"]);
  assert.doesNotMatch(text, /event_name|inputs\.|ref_name|secrets: inherit/);
  const [gateStep] = bridge.jobs["e2e-gate"].steps;
  assert.equal(bridge.jobs["e2e-gate"].outputs.run, `\${{ steps.${gateStep.id}.outputs.run }}`);
  assert.equal(gateStep.env.FROM_MAIN, GATE);
  assert.equal(gateStep.run.split("run=true").length, 2);
  assert.equal(JSON.stringify(bridge.jobs["e2e-gate"]).includes("secrets"), false);
  const job = bridge.jobs["mac-bridge"];
  assert.equal(job.environment, "e2e");
  assert.equal(job.needs, "e2e-gate");
  assert.equal(job.if, "needs.e2e-gate.outputs.run == 'true'");
  assert.deepEqual(job.permissions, { contents: "read" });
  assert.equal(job["runs-on"], "macos-15");
  assert.ok(job["timeout-minutes"] <= 30, String(job["timeout-minutes"]));
  assert.deepEqual(job.concurrency, { group: "e2e-mac-bridge", "cancel-in-progress": false });
  assert.deepEqual(job.env, { ELECTRON_SKIP_BINARY_DOWNLOAD: "0", BARKPARK_URL: "https://guerrilla.barkpark.cloud", BARKPARK_WORKSPACE: "barkever-test", BARKPARK_PROJECT: "default", BARKEVER_E2E_TRACE: "1" });
  assert.deepEqual(keyReasons(bridge, job), []);
  assert.doesNotMatch(JSON.stringify(job), /release|electron-builder|mac\/scripts\/(?:build|sign|rehearse)|keychain|CSC_|cache/i);
  const { steps } = job;
  const at = (run) => steps.findIndex((step) => step.run === run);
  const has = steps.findIndex((step) => step.env && Object.keys(step.env).every((k) => k.startsWith("HAS_")));
  const name = at('echo "E2E_DATASET=e2e-$(date -u +%Y%m%d%H%M%S)-$GITHUB_RUN_ID$(printf %02d "$GITHUB_RUN_ATTEMPT")1" | tee -a "$GITHUB_ENV"');
  const guard = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/production-guard.ts");
  const suite = at("pnpm --filter @barkever/mac e2e ask.spec.ts ai-edit.spec.ts");
  const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
  const close = steps.findIndex((step) => /^pkill -x Electron/.test(step.run ?? ""));
  const drop = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/drop-run.ts");
  assert.ok(has >= 0 && has < name && name < guard && guard < suite && suite < upload && upload < close && close < drop, JSON.stringify({ has, name, guard, suite, upload, close, drop }));
  assert.equal(drop, steps.length - 1);
  const minutes = steps.map((step) => step["timeout-minutes"]);
  assert.ok(minutes.every((m) => Number.isInteger(m) && m > 0), JSON.stringify(minutes));
  assert.ok(minutes.reduce((a, b) => a + b) <= job["timeout-minutes"], `${minutes.join(" + ")} > the job's timeout`);
  const secrets = (names) => Object.fromEntries(names.map((n) => [n, `\${{ secrets.${n} }}`]));
  assert.deepEqual(steps[has].env, Object.fromEntries(E2E.map((n) => [`HAS_${n}`, `\${{ secrets.${n} != '' }}`])));
  assert.match(steps[has].run, /exit 1/);
  assert.deepEqual(steps[guard].env, secrets(E2E));
  assert.deepEqual(steps[suite].env, secrets(E2E));
  assert.equal("if" in steps[guard] || "if" in steps[suite], false);
  assert.equal(steps[upload].if, "failure() && env.E2E_DATASET != ''");
  assert.equal(steps[close].if, "always()");
  assert.equal(steps[drop].if, "always() && env.E2E_DATASET != ''");
  assert.deepEqual(steps[drop].env, secrets(["BARKEVER_E2E_BARKPARK_TOKEN"]));
  assert.ok(steps.filter((_, i) => ![has, guard, suite, drop].includes(i)).every((step) => !JSON.stringify(step).includes("secrets")));
  const e2eName = ci.jobs.e2e.steps.find((step) => /E2E_DATASET=/.test(step.run ?? "")).run;
  assert.notEqual(steps[name].run, e2eName);
});

test("j10 runs only from a dispatch on main in this repo, through the e2e environment, reads nothing else, and deletes its dataset whatever happened", () => {
  const text = here.files["j10.yml"];
  const workflow = load(text);
  const { j10 } = workflow.jobs;
  assert.deepEqual(Object.keys(workflow.jobs), ["j10"]);
  assert.deepEqual(workflow.on, { workflow_dispatch: null });
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(j10.permissions, { contents: "read" });
  assert.equal(j10.environment, "e2e");
  assert.equal(j10.if, GATE.slice(4, -3));
  assert.deepEqual(keyReasons(workflow, j10), []);
  assert.doesNotMatch(text, /inputs\.|event_name|ref_name|cache:|secrets: inherit/);
  assert.deepEqual(j10.env, { BARKPARK_URL: "https://guerrilla.barkpark.cloud", BARKPARK_WORKSPACE: "barkever-test", BARKPARK_PROJECT: "default", J10_MINUTES: "60" });
  const { steps } = j10;
  const at = (run) => steps.findIndex((step) => step.run === run);
  const has = steps.findIndex((step) => step.env && Object.keys(step.env).every((k) => k.startsWith("HAS_")));
  const name = at('echo "J10_DATASET=j10-$(date -u +%Y%m%d%H%M%S)-$GITHUB_RUN_ID$(printf %02d "$GITHUB_RUN_ATTEMPT")" | tee -a "$GITHUB_ENV"');
  const guard = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/production-guard.ts");
  const suite = steps.findIndex((step) => step.id === "j10");
  const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
  const drop = at("node --require ../mac/src/ai/model-test-network.cjs --experimental-strip-types --no-warnings e2e/j10/drop-run.ts");
  assert.ok(has >= 0 && has < name && name < guard && guard < suite && suite < upload && upload < drop, JSON.stringify({ has, name, guard, suite, upload, drop }));
  assert.deepEqual(steps[has].env, Object.fromEntries(E2E.map((n) => [`HAS_${n}`, `\${{ secrets.${n} != '' }}`])));
  assert.match(steps[has].run, /exit 1/);
  assert.match(steps[suite].run, /^mkdir -p "\$RUNNER_TEMP\/j10"\npnpm j10 2>&1 \| tee "\$RUNNER_TEMP\/j10\/run\.log"\n$/);
  assert.equal(steps[upload].with.path, "${{ runner.temp }}/report");
  assert.equal(drop, steps.length - 1);
  const minutes = steps.map((step) => step["timeout-minutes"]);
  assert.ok(minutes.every((m) => Number.isInteger(m) && m > 0), JSON.stringify(minutes));
  assert.ok(minutes[suite] >= 75 && minutes[drop] === 10, JSON.stringify(minutes));
  assert.ok(minutes.reduce((a, b) => a + b) <= j10["timeout-minutes"], `${minutes.join(" + ")} > the job's timeout`);
  const secrets = (names) => Object.fromEntries(names.map((n) => [n, `\${{ secrets.${n} }}`]));
  assert.deepEqual(steps[guard].env, secrets(E2E));
  assert.deepEqual(steps[suite].env, secrets(E2E));
  assert.equal("if" in steps[guard] || "if" in steps[suite], false);
  for (const after of steps.slice(suite + 1)) assert.equal(after.if, "always() && env.J10_DATASET != ''");
  assert.deepEqual(steps[drop].env, secrets(["BARKEVER_E2E_BARKPARK_TOKEN"]));
  assert.ok(steps.filter((_, i) => ![has, guard, suite, drop].includes(i)).every((step) => !JSON.stringify(step).includes("secrets")));
});

test("a pull request job that reaches an e2e credential any way is caught", () => {
  const pr = (body) => withFile("pr.yml", `on: pull_request\npermissions:\n  contents: read\njobs:\n  leak:\n    runs-on: ubuntu-latest\n${body}`);
  for (const body of [
    "    steps:\n      - env: { K: '${{ secrets.BARKEVER_E2E_PASSWORD }}' }\n        run: echo\n",
    "    steps:\n      - env: { K: \"${{ secrets['BARKEVER_E2E_BARKPARK_TOKEN'] }}\" }\n        run: echo\n",
    "    steps:\n      - env: { K: '${{ toJSON(secrets) }}' }\n        run: echo\n",
  ]) assert.deepEqual(e2eReaders(pr(body)), ["ci.yml e2e", "j10.yml j10", "mac-bridge.yml mac-bridge", "pr.yml leak"], body);
  assert.deepEqual(e2eReaders(withFile("pr.yml", "on: pull_request\njobs:\n  leak:\n    uses: ./.github/workflows/ci.yml\n    secrets: inherit\n")), ["ci.yml e2e", "j10.yml j10", "mac-bridge.yml mac-bridge", "pr.yml leak"]);
});
