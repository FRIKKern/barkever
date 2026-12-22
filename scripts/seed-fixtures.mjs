#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { barkparkConfig } from "../app/src/server/config.ts";
import { SEED_CAP_MS, oneJob, writeAndPublish } from "../app/e2e/write-and-publish.ts";

const requested = process.argv[2];
if (requested === "production") { console.error("seed-fixtures: refusing to seed production"); process.exit(1); }

const cfg = JSON.parse(readFileSync(`${homedir()}/.config/barkpark/config.json`, "utf8"));
const { base, dataset, token } = barkparkConfig({ BARKPARK_URL: cfg.server, BARKPARK_DATASET: requested, BARKPARK_TOKEN: cfg.token });
const send = oneJob((path, body, signal) => fetch(base + path, { method: "POST", headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal }), SEED_CAP_MS);

for (const name of ["notebook", "note"]) {
  const res = await send(`/v1/schemas/${dataset}`, JSON.parse(readFileSync(new URL(`../contracts/barkpark/${name}.json`, import.meta.url))));
  if (!res.ok) throw new Error(`schema ${name} → ${res.status} ${res.text.slice(0, 300)}`);
}

const docs = readFileSync(new URL("../fixtures/notes.ndjson", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
for (let i = 0; i < docs.length; i += 25) {
  await writeAndPublish(send, dataset, docs.slice(i, i + 25));
}
console.log(`seed-fixtures: ${docs.length} docs → barkever/${dataset}`);
