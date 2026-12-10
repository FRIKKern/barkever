#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { meetings } from "./meetings.mjs";

const here = new URL("./", import.meta.url);
const read = (f) => readFileSync(new URL(`src/${f}`, here), "utf8");

const CSS = ["tokens", "base", "layout", "strip", "meeting", "log", "mobile"];
const JS = ["state", "dates", "side", "strip", "meeting", "draft", "log", "render", "states", "events", "boot"];

const docs = readFileSync(new URL("../../../fixtures/notes.ndjson", here), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const data = meetings(docs);
const json = JSON.stringify(data).replace(/</g, "\\u003c");
const html = read("shell.html")
  .replace("{{css}}", () => CSS.map((f) => read(`${f}.css`)).join("\n"))
  .replace("{{data}}", () => json)
  .replace("{{js}}", () => '"use strict";\n' + JS.map((f) => read(`${f}.js`)).join("\n"));

writeFileSync(new URL("index.html", here), html);
console.log(`f-meetings: index.html, ${data.meetings.length} meetings in ${data.series.length} series, ${Math.round(html.length / 1024)} KB`);
