#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { recall } from "./recall.mjs";

const here = new URL("./", import.meta.url);
const read = (f) => readFileSync(new URL(`src/${f}`, here), "utf8");

const CSS = ["tokens", "base", "layout", "ring", "hits", "mobile"];
const JS = ["state", "score", "ring", "hits", "preview", "render", "states", "events", "boot"];

const docs = readFileSync(new URL("../../../fixtures/notes.ndjson", here), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const data = recall(docs);
const json = JSON.stringify(data).replace(/</g, "\\u003c");
const html = read("shell.html")
  .replace("{{css}}", () => CSS.map((f) => read(`${f}.css`)).join("\n"))
  .replace("{{data}}", () => json)
  .replace("{{js}}", () => '"use strict";\n' + JS.map((f) => read(`${f}.js`)).join("\n"));

writeFileSync(new URL("index.html", here), html);
console.log(`e-recall: index.html, ${data.notes.length} notes, ${data.notes.reduce((s, n) => s + n.passages.length, 0)} passages, ${Math.round(html.length / 1024)} KB`);
