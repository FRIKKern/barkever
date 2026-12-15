import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReadme, checkSvg } from "./check-readme.mjs";

const file = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const svg = file("docs/img/architecture-light.svg");

test("a working image cannot hide a broken destination in a Markdown link, table or HTML", () => {
  const good = "[![map](docs/img/architecture-light.svg)](docs/ROADMAP.md#p7-triage)";
  assert.deepEqual([...checkReadme(good)], ["docs/img/architecture-light.svg"]);
  for (const bad of [
    good.replace("ROADMAP", "missing"),
    "| Page |\n|---|\n| [map][page] |\n\n[page]: docs/missing.md",
    "<a href='missing.md'>lost</a>",
    '<source srcset="docs/img/architecture-light.svg 1x, missing.svg 2x">',
    "[outside](%2e%2e/outside.md)",
  ]) assert.throws(() => checkReadme(bad), /missing|invalid relative path/);
  assert.doesNotThrow(() => checkReadme("`[code](missing.md)`"));
});

test("local fragments must name an anchor in the linked document", () => {
  const doc = [
    "# Walks on *Skye*",
    "## `Run it`!",
    "## Run it",
    "## [Café](#caf%C3%A9)",
    "",
    "The route",
    "---",
    "",
    '<a name="start"></a>',
    '<span id="end"></span>',
    "",
    "```md",
    "# Example",
    "```",
  ].join("\n");
  for (const target of [
    "#walks-on-skye", "#run-it", "#run-it-1", "#the-route", "#start", "#end",
    "./README.md#run-it", "docs/ROADMAP.md#p7-triage", "CONTRIBUTING.md?plain=1#see-screens-without-barkpark",
    "docs/img/architecture-light.svg#desc", "https://example.test/#external",
  ]) assert.doesNotThrow(() => checkReadme(doc + "\n\n[Read](" + target + ")"));
  for (const target of [
    "#missing", "#example", "#run-it-2", "README.md#missing", "docs/ROADMAP.md#run-it",
    "CONTRIBUTING.md#see-screens-without-park", "docs/img/architecture-light.svg#missing",
  ]) assert.throws(() => checkReadme(doc + '\n\n<a href="' + target + '">Read</a>'), /missing anchor/);
  assert.throws(() => checkReadme("[Lost](#missing)"), /missing anchor #missing/);
});

test("picture pairs have two colour schemes and a meaningful fallback", () => {
  const picture = file("README.md").match(/<picture>[\s\S]*?<\/picture>/)[0];
  assert.equal(checkReadme(picture).size, 2);
  for (const change of [picture.replace("-dark.svg", "-light.svg"), picture.replace("dark)", "light)"), picture.replace("light)", "dark)"), picture.replace('alt="Barkever"', 'alt="  "')]) {
    assert.throws(() => checkReadme(change), /picture/);
  }
});

test("README copy stays free of placeholders, model names and home paths", () => {
  for (const word of ["TBD", "TODO", "FIXME", "Claude", "GPT-5", "Gemini", "Astra", "Opus", "Fable", "Neon", "/Users/"]) {
    assert.throws(() => checkReadme(word), /placeholder/);
  }
});

test("XML parsing and SVG policy reject unsafe resources and broken artwork", () => {
  assert.doesNotThrow(() => checkSvg(svg));
  for (const edit of [
    svg.replace("</desc>", "</title>"),
    svg.replace("</desc>", " https://example.test/</desc>"),
    svg.replace(/<title.*?<\/title>/, ""),
    svg.replace(/<desc.*?<\/desc>/, "<desc> </desc>"),
    svg.replace("0 0 830", "0 0 800"),
    svg.replace("prefers-reduced-motion", "no-motion"),
    svg.replace("none!important", "running"),
    svg.replace("<svg ", '<svg onload="test()" '),
    ...["<script/>", "<foreignObject/>", '<use href="elsewhere.svg#id"/>', '<path fill="url(//host/ink)"/>',
      '<style>@import "elsewhere.css"</style>', "<style>text{fill:url(&#x68;ttps://host/x)}</style>",
      "<style>g{animation:step 1s steps(2.5,end)}</style>"].map(extra => svg.replace("</svg>", extra + "</svg>")),
  ]) assert.throws(() => checkSvg(edit));
});
