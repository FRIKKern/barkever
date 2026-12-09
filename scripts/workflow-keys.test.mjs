import { test } from "node:test";
import assert from "node:assert/strict";
import { keyProblems, keyReasons, load, repo } from "./workflow-keys.mjs";

const here = repo();
const withFile = (name, text) => ({ ...here.files, [name]: text });

test("every job in the repo holds no write power, or is pinned with every file it runs", () => {
  assert.deepEqual(keyProblems(here.files, here.pins, here.read), []);
  assert.deepEqual(here.pins.jobs.map((p) => p.job).sort(), ["promote.yml promote", "release.yml sign", "sync-pack.yml act"]);
});

const SIGNING = ["APPLE_TEAM_ID", "MACOS_CERT_P12_BASE64", "MACOS_CERT_PASSWORD", "ASC_KEY_P8_BASE64", "ASC_KEY_ID", "ASC_ISSUER_ID", "APPLE_ID", "APPLE_APP_PASSWORD"];
const TAG_ONLY = "startsWith(github.ref, 'refs/tags/v') && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')";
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

test("only the release sign job names a signing secret, and it deploys to the release environment on v* tags alone", () => {
  assert.deepEqual(signingReaders(here.files), ["release.yml sign"]);
  const release = load(here.files["release.yml"]);
  assert.deepEqual(release.permissions, { contents: "read" });
  assert.deepEqual(Object.keys(release.jobs), ["unsigned", "sign"]);
  const { sign, unsigned } = release.jobs;
  assert.equal(sign.environment, "release");
  assert.equal(sign.if, TAG_ONLY);
  assert.deepEqual(sign.permissions, { contents: "read", checks: "read", statuses: "read" });
  assert.deepEqual(keyReasons(release, sign).map((why) => why.replace(/^reads secret /, "")).sort(), [...SIGNING].sort());
  assert.equal(unsigned.if, "${{ !startsWith(github.ref, 'refs/tags/v') }}");
  assert.equal("environment" in unsigned, false);
  assert.deepEqual(keyReasons(release, unsigned), []);
});

test("the sign job proves the tag commit is on main and green before any secret, and the gate sees presence only", () => {
  const { sign } = load(here.files["release.yml"]).jobs;
  const touches = (step) => /\bsecrets\b/.test(JSON.stringify(step));
  const verify = sign.steps.findIndex((step) => step.run === VERIFY);
  assert.ok(verify > 0, "the tag verification step is missing");
  assert.ok(verify < sign.steps.findIndex(touches), "a step touches secrets before the tag verification");
  assert.equal(sign.steps.slice(0, verify).some((step) => step.run), false);
  assert.equal(sign.steps[0].with["fetch-depth"], 0);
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
