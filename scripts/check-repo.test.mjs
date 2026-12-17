import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { PACK_DIR } from "./pack-door.mjs";
import { IMG, problems } from "./check-repo.mjs";
import { cleanup } from "./test-cleanup.mjs";

const temp = mkdtempSync(join(tmpdir(), "check-repo-"));
cleanup([temp]);

const root = new URL("..", import.meta.url).pathname;
const tracked = execFileSync("git", ["ls-files", "-z", "--cached"], { cwd: root, encoding: "utf8" })
  .split("\0").filter(Boolean)
  .filter((f) => { try { return statSync(join(root, f)).isFile(); } catch { return false; } });

const cli = (cwd) => new Promise((done) => execFile("node", ["scripts/check-repo.mjs"], { cwd, encoding: "utf8" }, (error, stdout, stderr) => done({ status: error ? error.code : 0, stdout, stderr })));
const clean = cli(root);

const TYPE_ERROR = "export const n: number = 'not a number'\n";
const typePlants = { "app/e2e/planted.ts": "app", "mac/e2e/planted.ts": "mac", "mac/src/planted.ts": "mac" };
function copy(modules = ["node_modules", "app/node_modules", "mac/node_modules"]) {
  const dir = mkdtempSync(join(temp, "copy-"));
  for (const f of tracked) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(root, f), join(dir, f)); }
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "--", "."], { cwd: dir });
  for (const m of modules) symlinkSync(join(root, m), join(dir, m));
  return dir;
}
const commandPlants = {
  "leak.txt": [["OPENAI", "API", "KEY"].join("_") + "=abc123\n", "leak.txt: looks like a secret"],
  "big.txt": ["a".repeat(1024 * 1024 + 1), "big.txt: over 1 MB"],
  "docs/img/planted.png": ["a".repeat(301 * 1024), "docs/img/planted.png: 301 KB, cap 300 KB"],
};
const typed = (() => {
  const dir = copy();
  for (const f of Object.keys(typePlants)) writeFileSync(join(dir, f), TYPE_ERROR);
  for (const [f, [text]] of Object.entries(commandPlants)) writeFileSync(join(dir, f), text);
  return cli(dir);
})();

const texts = new Map();
const sizes = new Map();
const cached = (map, f, load) => (map.has(f) ? map.get(f) : map.set(f, load(join(root, f))).get(f));
function repo() {
  const planted = new Map();
  const reported = new Map();
  const read = (f) => (planted.has(f) ? planted.get(f) : cached(texts, f, (p) => readFileSync(p, "utf8")));
  const size = (f) => reported.get(f) ?? (planted.has(f) ? Buffer.byteLength(planted.get(f)) : cached(sizes, f, (p) => statSync(p).size));
  const write = (f, text, bytes) => { planted.set(f, text); if (bytes !== undefined) reported.set(f, bytes); };
  return { read, size, write, problems: () => problems([...new Set([...tracked, ...planted.keys()])], read, size) };
}
const checked = (plant) => { const d = repo(); plant(d); return d.problems(); };

test("an SVG with a synthetic secret fails", () => {
  const token = ["github", "pat", "a".repeat(20)].join("_");
  assert.deepEqual(checked((d) => {
    d.write("docs/img/planted.png", token);
    d.write("docs/img/planted.svg", `<svg><text>${token}</text></svg>`);
  }), [
    "docs/img/planted.svg: looks like a secret",
  ]);
});

test("personal home paths fail in Markdown and SVG", () => {
  const path = "/Users/example-user.2/project";
  assert.deepEqual(checked((d) => {
    d.write("reference/planted.md", `See \`${path}\`.`);
    d.write("reference/planted.SVG", `<svg><text>file://${path}</text></svg>`);
    d.write("reference/shared.md", "See `/Users/Shared/project` or `/Users/<name>/project`.");
    d.write("reference/planted.txt", path);
  }), [
    "reference/planted.md: hardcoded personal home path",
    "reference/planted.SVG: hardcoded personal home path",
  ]);
});

test("README checks the image fallback, each srcset candidate, and inline Markdown images", () => {
  assert.deepEqual(checked((d) => d.write("README.md", `
<picture>
  <source srcset='docs/img/hero-dark.webp 1x, docs/img/missing-dark.webp?width=2#preview 2x, docs/img/missing-wide.webp 3x'>
  <img data-src="docs/img/ignored.webp" src=docs/img/missing-light.webp>
</picture>

[![Missing](docs/img/missing-chart.svg#preview)](docs/missing.md)
`)), [
    'README.md: image target "docs/img/missing-dark.webp" is not a tracked file',
    'README.md: image target "docs/img/missing-wide.webp" is not a tracked file',
    'README.md: image target "docs/img/missing-light.webp" is not a tracked file',
    'README.md: image target "docs/img/missing-chart.svg" is not a tracked file',
  ]);
});

test("README accepts tracked image paths with suffixes and external URLs", () => {
  assert.deepEqual(checked((d) => {
    d.write("docs/img/with space (2).svg", "<svg/>");
    d.write("README.md", `
<picture>
  <source SRCSET="./docs/img/hero-dark.webp?size=1200,800#preview 1x, https://example.test/a.webp 2x">
  <img alt="src='ignored.webp'" src='http://example.test/a.webp'>
</picture>

![Preview](<./docs/img/with%20space%20(2).svg?width=1200#preview> "Title")
![Roadmap](docs/img/../img/roadmap.svg#preview)
`);
  }), []);
});

test("README accepts tracked root-relative Markdown and picture images", () => {
  const readme = `
<picture>
  <source srcset="/docs/img/hero-dark.webp 1x, /docs/img/hero-dark.webp?size=1200 2x">
  <img src="/docs/img/hero-light.webp" srcset="/docs/img/hero-light.webp 2x">
</picture>

![Roadmap](/docs/img/roadmap.svg#preview)
`;
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README reports a missing root-relative Markdown image", () => {
  assert.deepEqual(checked((d) => d.write("README.md", "![Missing](/docs/img/missing.svg?size=1200#preview)")), [
    'README.md: image target "/docs/img/missing.svg" is not a tracked file',
  ]);
});

test("README reports missing root-relative picture and srcset images", () => {
  const readme = `
<picture>
  <source srcset="/docs/img/hero-dark.webp 1x, /docs/img/missing-dark.webp 2x">
  <img src="/docs/img/missing-light.webp" srcset="/docs/img/missing-wide.webp 2x">
</picture>
`;
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "/docs/img/missing-dark.webp" is not a tracked file',
    'README.md: image target "/docs/img/missing-light.webp" is not a tracked file',
    'README.md: image target "/docs/img/missing-wide.webp" is not a tracked file',
  ]);
});

test("README accepts protocol-relative image URLs", () => {
  const readme = `<img srcset="//host/x.png 2x">

![External](//host/x.png)
`;
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README ignores images inside inline code spans", () => {
  const readme = [
    "![Hero](docs/img/hero-light.webp)",
    "",
    "Use `![Example](missing-single.png)` in Markdown.",
    "Use `` `![Example](missing-double.png)` `` to show the backticks.",
    "Use ```` ``` ![Example](missing-quadruple.png) ```` to show three backticks.",
    "Use `<!--` and `--> ![Example](missing-after-comment.png)` to show comment delimiters.",
    "Use ``a multiline example",
    "![Example](missing-multiline.png)`` in a guide.",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README ignores escaped image markers while checking images after escaped backslashes", () => {
  const readme = String.raw`![Hero](docs/img/hero-light.webp)

Use \![Example](missing-escaped.png) or \\\![Example](missing-escaped-after-backslash.png).`;
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
  assert.deepEqual(checked((d) => d.write("README.md", readme + String.raw`
\\![Example](missing-after-backslash.png)`)), [
    'README.md: image target "missing-after-backslash.png" is not a tracked file',
  ]);
});

test("README checks images after unmatched and escaped backticks", () => {
  const readme = [
    "![Hero](docs/img/hero-light.webp)",
    "",
    "An unmatched `` delimiter before ![Example](missing-after-unmatched.png).",
    "",
    "Another unmatched `` delimiter in a new paragraph.",
    "",
    "An escaped \\` delimiter before ![Example](missing-after-escaped.png) and a lone `.",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-unmatched.png" is not a tracked file',
    'README.md: image target "missing-after-escaped.png" is not a tracked file',
  ]);
});

const readmeBlockStarts = {
  "an ATX heading": "# Heading `",
  "a thematic break": "* * *\nAnother paragraph `",
  "a setext underline": "===\nAnother paragraph `",
  "a block quote": "> Quote `",
  "a list item": "- Item `",
  "an HTML block": "<div>\nHTML block `\n</div>",
  "an HTML declaration": "<!DOCTYPE html>\nAnother paragraph `",
  "a CDATA block": "<![CDATA[ ` ]]>",
};
for (const [block, start] of Object.entries(readmeBlockStarts)) {
  test(`README checks images before ${block}`, () => {
    const readme = `A lone \` before ![Real](missing.png)\n${start}\n`;
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing.png" is not a tracked file',
    ]);
  });
}

test("README checks images after a heading with an unmatched backtick", () => {
  const readme = "   ###### Heading `\n![Real](missing.png) and another `\n";
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing.png" is not a tracked file',
  ]);
});

test("README allows multiline code spans within a paragraph and within a quote", () => {
  const readme = [
    "An example `first line",
    "2. ![Example](missing-ordered.png)`",
    "",
    "> An example `first line",
    "> ![Example](missing-quoted.png)`",
    "",
    "![Real](docs/img/hero-light.webp)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README recognizes a real comment after a multiline code span with HTML", () => {
  const readme = [
    "Use `a tag like",
    '<a title="` for an example.',
    "",
    "<!--",
    "~~~md",
    "-->",
    "![Real](missing-after-comment.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-comment.svg" is not a tracked file',
  ]);
});

test("README recognizes a real comment after literal <! text in a multiline code span", () => {
  const readme = [
    "Use `a tag like",
    '<! example <a title="` for an example.',
    "<!--",
    "~~~md",
    "-->",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README matches the full backtick run in a multiline code span inside a list and quote", () => {
  const readme = [
    "- > Use ``a tag like",
    '  > A lone ` and <a title=" as an example',
    "  > across lines``.",
    "  >",
    "  > <!--",
    "  > ~~~md",
    "  > -->",
    "  > ![Real](missing-after-comment.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-comment.svg" is not a tracked file',
  ]);
});

for (const [name, separator] of Object.entries({ "a blank line": "", "an ATX heading": "# Heading" })) {
  test(`README ends the search for a matching backtick at ${name}`, () => {
    const readme = [
      "An unmatched ` delimiter before ![Visible](missing-before-boundary.svg).",
      separator,
      '<a title="` in an attribute',
      '    <!-- still in the attribute">link</a>',
      "",
      "~~~md",
      "![Example](missing-example.svg)",
      "~~~",
      "![Real](missing-after-fence.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-before-boundary.svg" is not a tracked file',
      'README.md: image target "missing-after-fence.svg" is not a tracked file',
    ]);
  });
}

test("README removes fences before interpreting inline code and HTML comments", () => {
  const readme = [
    "Use `<!--` to start a comment.",
    "```md",
    "",
    "![Example](missing.png)",
    "```",
    "<!-- a real comment -->",
    "![Real](docs/img/hero-light.webp)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README checks images after a fence marker inside an HTML comment block", () => {
  const readme = "<!--\n```md\n-->\n![Real](missing.png)\n";
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing.png" is not a tracked file',
  ]);
});

test("README fences close with the same character, sufficient length, and at most three spaces of indent", () => {
  const readme = [
    "   ````md",
    "```",
    "",
    "![Example](missing-backtick-fence.png)",
    "~~~",
    "  `````\t",
    "  ~~~~md `example`",
    "   ~~~~~ trailing text",
    "    ~~~~",
    "",
    "![Example](missing-tilde-fence.png)",
    "   ~~~~",
    "<!-- a real comment",
    "",
    "![Example](missing-comment.png)",
    "-->",
    "![Real](missing-after-fences.png)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fences.png" is not a tracked file',
  ]);
});

test("README recognizes fenced examples relative to their list item", () => {
  const readme = [
    "- Item",
    "",
    "    ```md",
    "",
    "    ![Example](missing-list-example.png)",
    "  ```",
    "  ![Real](missing-list-image.png)",
    "",
    "  10. Nested item",
    "      ~~~md",
    "",
    "      ![Example](missing-nested-example.png)",
    "",
    "![Real](missing-after-list.png)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-list-image.png" is not a tracked file',
    'README.md: image target "missing-after-list.png" is not a tracked file',
  ]);
});

for (const [containers, lines] of Object.entries({
  "an ordered list then a quote": ["1. Item", "    > ```md", "    > ![Example](missing-example.svg)", "    > ````", "    > ![Real](missing-real.svg)"],
  "an unordered list then a quote": ["- Item", "    > ~~~md", '    > <img src="missing-example.svg">', "    > ~~~", "    > ![Real](missing-real.svg)"],
  "a quote then a list": ["> - ```md", ">   ![Example](missing-example.svg)", ">   ```", ">   ![Real](missing-real.svg)"],
  "alternating lists and quotes": ["1. > - > ~~~md", "   >   > ![Example](missing-example.svg)", "   >   > ~~~", "   >   > ![Real](missing-real.svg)"],
})) {
  test(`README recognizes fenced examples in ${containers}`, () => {
    assert.deepEqual(checked((d) => d.write("README.md", lines.join("\n"))), [
      'README.md: image target "missing-real.svg" is not a tracked file',
    ]);
  });
}

test("README checks an img with a comment opener in a quoted attribute", () => {
  const readme = [
    '<img alt="<!--" src="missing.png">',
    `<img alt='<!-- >' src='missing-single-quote.png'>`,
    "",
    '<!-- A real comment with <img src="missing-comment.png"> -->',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing.png" is not a tracked file',
    'README.md: image target "missing-single-quote.png" is not a tracked file',
  ]);
});

for (const [name, tag] of Object.entries({
  double: ['<a title="foo', '    <!-- bar">link</a>'],
  single: ["<a", " title='foo", "    <!-- bar >", "baz'>link</a>"],
})) {
  test(`README recognizes fences after multiline ${name}-quoted HTML attributes`, () => {
    const readme = [
      ...tag,
      "",
      "```md",
      "![Example](missing-markdown-example.svg)",
      '<img src="missing-html-example.svg">',
      "```",
      "![Real](missing-after-fence.svg)",
      "",
      "<!-- a real comment",
      "~~~md",
      "![Example](missing-comment-example.svg)",
      '<img src="missing-comment-html.svg">',
      "-->",
      "![Real](missing-after-comment.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-after-fence.svg" is not a tracked file',
      'README.md: image target "missing-after-comment.svg" is not a tracked file',
    ]);
  });
}

test("README recognizes fences after a quote marker inside an HTML attribute", () => {
  const readme = [
    '<div title="first',
    "> second",
    '<!-- third">text</div>',
    "",
    "~~~md",
    "![Example](missing-example.svg)",
    "~~~",
    "![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

test("README recognizes a blockquote fence after a paragraph with an unfinished HTML attribute", () => {
  const readme = [
    'An unfinished tag example <a title="',
    "",
    "> ~~~md",
    "> ![Example](missing-example.svg)",
    "> ~~~",
    "> ![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

test("README recognizes a blockquote fence that interrupts an unfinished inline HTML attribute", () => {
  const readme = [
    'An unfinished tag example <a title="',
    "> ~~~md",
    "> ![Example](missing-example.svg)",
    "> ~~~",
    "> ![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

for (const [name, marker] of Object.entries({ heading: "# Heading", "thematic break": "* * *" })) {
  test(`README recognizes a real comment after an unfinished inline HTML attribute and a ${name}`, () => {
    const readme = [
      'An unfinished tag example <a title="',
      marker,
      "<!--",
      "~~~md",
      "-->",
      "![Real](missing-after-comment.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-after-comment.svg" is not a tracked file',
    ]);
  });
}

for (const tag of ["pre", "script", "style", "textarea"]) {
  test(`README recognizes fences after a blank line in a ${tag} attribute`, () => {
    const readme = [
      `<${tag} title="first`,
      "",
      `${tag === "pre" ? "<!--" : "&lt;!--"} literal attribute text">demo</${tag}>`,
      "",
      "~~~md",
      "![Example](missing-example.svg)",
      "~~~",
      "![Real](missing-after-fence.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-after-fence.svg" is not a tracked file',
    ]);
  });
}

test("README treats quote and fence markers and an HTML comment in a pre block as raw HTML", () => {
  const readme = [
    "> - <PRE>",
    ">   > ~~~md",
    ">   <!-- literal text",
    ">   -->",
    ">   </PRE>",
    ">   ~~~md",
    ">   ![Example](missing-example.svg)",
    ">   ~~~",
    ">   ![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

test("README checks images after the comment following a filtered textarea", () => {
  const readme = [
    "<textarea>",
    "~~~md",
    "<!-- literal placeholder",
    "~~~",
    "</textarea>",
    "",
    "![Hidden](missing-example.svg)",
    "",
    "<!-- Notes -->",
    "",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README checks images inside pre and after an HTML comment that outlasts the block", () => {
  const readme = [
    "<pre>",
    '<img src="missing-in-pre.svg">',
    "<!-- literal placeholder",
    "</pre>",
    "![Hidden](missing-example.svg)",
    "Notes <!-- details -->",
    "![Real](missing-after-pre.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-in-pre.svg" is not a tracked file',
    'README.md: image target "missing-after-pre.svg" is not a tracked file',
  ]);
});

test("README recognizes a fence after the blank line ending an HTML block with a nested pre tag", () => {
  const readme = [
    "<div>",
    "<pre>",
    "Example",
    "",
    "~~~md",
    "![Example](missing-example.svg)",
    "~~~",
    "",
    "</pre>",
    "</div>",
    "",
    "![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

test("README recognizes a fence after CDATA containing an unfinished HTML attribute", () => {
  const readme = [
    '<![CDATA[ <a title="',
    "]]>",
    "~~~md",
    "![Example](missing-example.svg)",
    "~~~",
    "![Real](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

test("README treats a self-closing pre tag as a type 7 HTML block until a blank line", () => {
  const readme = [
    "<pre/>",
    "![Example](missing-example.svg)",
    '<img src="missing-pre-html.svg">',
    "",
    "![Real](missing-after-pre.svg)",
    "",
    "<pre/>",
    "",
    "~~~md",
    "![Fenced](missing-fenced.svg)",
    "~~~",
    "![After](missing-after-fence.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-pre-html.svg" is not a tracked file',
    'README.md: image target "missing-after-pre.svg" is not a tracked file',
    'README.md: image target "missing-after-fence.svg" is not a tracked file',
  ]);
});

const readmeParsingRegressions = [
  {
    name: "checks an image after a comment interrupting an unfinished inline tag",
    lines: ['Example <span title="', "<!--", "~~~md", "-->", "![Real](missing-real.svg)"],
  },
  {
    name: "checks only visible HTML images after a filtered textarea nested in a div",
    lines: [
      "<div>",
      "<textarea>",
      "<!-- literal placeholder",
      "</textarea>",
      '<img src="missing-example.svg">',
      "<!-- Notes -->",
      '<img src="missing-real.svg">',
      "</div>",
    ],
  },
  {
    name: "checks only HTML images in raw HTML blocks",
    lines: ["<pre>", "`", '<img src="missing-real.svg">', "`", "</pre>", "", "<div>", "~~~md", "![Example](missing-example.svg)", "~~~", "</div>"],
  },
  {
    name: "ignores an image in a comment starting on another comment's closing line",
    lines: ["<!-- First --> <!-- Second", '<img src="missing-example.svg">', "-->", "", "![Real](missing-real.svg)"],
  },
  {
    name: "checks a Markdown image after an escaped comment opener",
    lines: [String.raw`Text \<!-- ![Real](missing-real.svg) -->`],
  },
  {
    name: "ignores HTML images in indented code blocks",
    lines: ['    <img src="missing-example.svg">', "", "![Real](missing-real.svg)"],
  },
];

for (const { name, lines } of readmeParsingRegressions) {
  test(`README ${name}`, () => {
    assert.deepEqual(checked((d) => d.write("README.md", lines.join("\n"))), [
      'README.md: image target "missing-real.svg" is not a tracked file',
    ]);
  });
}

test("README treats a terminated comment as a block even if it contains an attribute closer", () => {
  const readme = [
    'Example <span title="',
    "<!-- Real comment",
    '">',
    '<img src="missing-example.svg">',
    "-->",
    "",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README treats a line-leading unclosed comment as a block through EOF", () => {
  const readme = [
    'Example <span title="',
    "<!-- Real comment",
    '">',
    '<img src="missing-example.svg">',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), []);
});

test("README ignores HTML images inside a comment spanning raw blocks across a blank line", () => {
  const readme = [
    "<div>",
    "<!-- Notes",
    "",
    '<img src="missing-example.svg">',
    "-->",
    '<img src="missing-real.svg">',
    "</div>",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README only scans inline HTML tags that match the opening and closing tag grammar", () => {
  const readme = [
    'Use <img / src="missing-example.svg"> as a counterexample.',
    'Malformed <img src="missing-adjacent.svg"alt="Example"> is literal too.',
    'Closing </img title="![Visible](missing-in-literal.svg)"> is literal.',
    'Valid <img src="missing-real.svg" /> still renders.',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
    'README.md: image target "missing-in-literal.svg" is not a tracked file',
  ]);
});

test("README respects inline comments, declarations, processing instructions, and CDATA", () => {
  const readme = [
    'Text <!-- Normal <img src="missing-comment.svg"> -->',
    'Text <?note <img src="missing-instruction.svg"> ?>',
    'Text <!DOCTYPE <img src="missing-declaration.svg"> trailing>',
    'Text <![CDATA[ <img src="missing-cdata.svg"> ]]>',
    "Text <!--> ![Real](missing-empty-comment.svg)",
    "Text <!---> ![Real](missing-short-comment.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-empty-comment.svg" is not a tracked file',
    'README.md: image target "missing-short-comment.svg" is not a tracked file',
  ]);
});

test("README ignores images in complete reference definition titles", () => {
  const readme = [
    '[guide]: https://example.test "![Example](missing-double.svg)"',
    "[notes]:",
    "    <docs/notes.md>",
    "    '![Example](missing-single.svg)'",
    String.raw`[handbook]: docs/handbook.md (title ![Example]\(missing-paren.svg\))`,
    '[draft]: docs/draft.md',
    '"![Visible](missing-invalid-title.svg)" trailing text',
    "",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-invalid-title.svg" is not a tracked file',
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

for (const [name, block] of Object.entries({
  "a standalone img tag": '<img src="docs/img/hero-light.webp">',
  "a picture": '<picture>\n<img src="docs/img/hero-light.webp">\n</picture>',
  "an img tag inside an adjacent comment": '<!-- First --> <!-- Second\n<img src="missing-example.svg">\n-->',
})) {
  test(`README scans Markdown after the blank line ending ${name}`, () => {
    const readme = `${block}\n![Literal](missing-literal.svg)\n\n![Real](missing-real.svg)`;
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-real.svg" is not a tracked file',
    ]);
  });
}

test("README ignores images with incomplete inline destinations", () => {
  const readme = [
    "![Example](missing.svg without a closing parenthesis",
    "![Example](missing-title.svg \"unterminated title)",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README checks image destinations with nested and escaped parentheses", () => {
  const readme = String.raw`![Nested](docs/img/diagram(v2(dark)).svg)
![Escaped](docs/img/diagram\(light\).svg)`;
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "docs/img/diagram(v2(dark)).svg" is not a tracked file',
    'README.md: image target "docs/img/diagram(light).svg" is not a tracked file',
  ]);
});

test("README ignores image-like syntax in inline link and image titles", () => {
  const readme = [
    '![Hero](docs/img/hero-light.webp "Example ![Demo](missing-example.svg)")',
    "![Hero](docs/img/hero-light.webp 'Example ![Demo](missing-single.svg)')",
    String.raw`![Hero](docs/img/hero-light.webp (Example ![Demo]\(missing-paren.svg\)))`,
    '[![Real](missing-real.svg)](docs/ROADMAP.md "Example ![Demo](missing-link-title.svg)")',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README decodes Markdown image destination references once before processing escapes", () => {
  assert.deepEqual(checked((d) => {
    d.write("docs/img/a&b.svg", "<svg/>");
    d.write("docs/img/a&amp;b.svg", "<svg/>");
    d.write("docs/img/a&ampb.svg", "<svg/>");
    d.write("docs/img/escaped&value.svg", "<svg/>");
    d.write("docs/img/paren(.svg", "<svg/>");
    d.write("README.md", String.raw`![Named](docs/img/a&amp;b.svg)
![Numeric](<docs/img/a&#x26;b.svg>)
![Once](docs/img/a&amp;amp;b.svg)
![Escaped](docs/img/escaped\&amp;value.svg)
![Decoded escape](docs/img/paren&bsol;&lpar;.svg)
![No semicolon](docs/img/a&ampb.svg)`);
  }), []);
});

test("README scans GFM table cells independently and ignores excess cells", () => {
  const readme = [
    "| Notes | Image |",
    "| :--- | ---: |",
    "===",
    "| ` | ![Real](missing-real.svg) ` | ![Excess](missing-extra.svg) |",
    "| `a\\|![Literal](missing-example.svg)` | ![Other](missing-other.svg) |",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
    'README.md: image target "missing-other.svg" is not a tracked file',
  ]);
});

test("README distinguishes Setext underlines from one-column GFM table delimiters", () => {
  const readme = [
    "| Heading |",
    "---",
    "| ` |",
    "| ![Literal](missing-example.svg) ` |",
    "",
    "Header",
    ":---",
    "| ` |",
    "| ![Real](missing-real.svg) ` |",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README ends a GFM table at a pipe-only line", () => {
  const readme = ["| Note |", "| --- |", "|", "left | ![Real](missing-real.svg)"].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README ignores image-like syntax inside bare FTP autolinks", () => {
  const readme = [
    "URL ftp://example.test/![Example](missing-example.svg)",
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README does not scan image-like syntax inside CommonMark and GFM autolinks", () => {
  const readme = [
    "<https://example.test/![Demo](missing-angle.svg)>",
    "URL https://example.test/![Demo](missing-http.svg)",
    "URL www.example.test/![Demo](missing-www.svg)",
    '[URL https://example.test](docs/ROADMAP.md "![Demo](missing-title.svg)")',
    "![Real](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README checks an image whose label contains a nested link with brackets in its title", () => {
  const readme = [
    '![Logo [caption](guide.md "Section ] continued")](missing-logo.svg)',
    '![Other ![Nested](not-rendered.svg "Details [inside")](missing-other.svg)',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-logo.svg" is not a tracked file',
    'README.md: image target "missing-other.svg" is not a tracked file',
  ]);
});

test("README keeps lazy Setext-like lines inside a quoted code span", () => {
  const readme = [
    "> Here is an `example",
    "===",
    "![Example](missing-example.svg)`",
    "",
    "> A heading with a literal `",
    "> ===",
    "![Real](missing-real.svg)`",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README only consumes lowercase www. GFM autolinks", () => {
  const readme = [
    "See WWW.example.test/![Logo](missing-logo.svg)",
    "See Www.example.test/![Logo](missing-other.svg)",
    "See www.example.test/![Literal](missing-example.svg)",
    "See HTTPS://example.test/![Literal](missing-http-example.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-logo.svg" is not a tracked file',
    'README.md: image target "missing-other.svg" is not a tracked file',
  ]);
});

for (const tag of ["title", "textarea", "style", "xmp", "iframe", "noembed", "noframes", "script", "plaintext"]) {
  test(`README follows GFM tagfilter for inline and block ${tag} markup`, () => {
    const readme = [
      `Example <${tag}>![Logo](missing-logo.svg)</${tag}>`,
      "",
      `<${tag.toUpperCase()}>`,
      "![Literal](missing-example.svg)",
      '<img src="missing-html.svg">',
      `</${tag.toUpperCase()}>`,
      "",
      "![After](missing-after.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-html.svg" is not a tracked file',
      'README.md: image target "missing-logo.svg" is not a tracked file',
      'README.md: image target "missing-after.svg" is not a tracked file',
    ]);
  });
}

test("README suppresses GFM autolinks until an enclosing inactive link bracket closes", () => {
  const readme = [
    "[wrapper [inner](guide.md) https://example.test/![Logo](missing-logo.svg)]",
    "[wrapper [inner][guide] ftp://example.test/![Other](missing-other.svg)]",
    "https://example.test/![Literal](missing-example.svg)",
    "",
    "[guide]: guide.md",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-logo.svg" is not a tracked file',
    'README.md: image target "missing-other.svg" is not a tracked file',
  ]);
});

test("README does not consume a destination or title for an inactive nested link", () => {
  const readme = [
    '![[[inner](guide.md)](guide.md "title ] here")](missing-logo.svg)',
    '![[[inner][guide]](guide.md "title ] here")](missing-reference-logo.svg)',
    "![Real](missing-real.svg)",
    "",
    "[guide]: guide.md",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README resets the link opener guard for a literal link bracket and keeps it for an image bracket", () => {
  const readme = [
    '[outer [inner](u) [literal]](link "![Example](missing-example.svg)")',
    "",
    '[outer [inner](u) ![literal]](link "![Real](missing-real.svg)")',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README checks reference image targets and ignores images in a resolved description", () => {
  const readme = [
    "![Logo ![Example](missing-example.svg)][hero]",
    "![Collapsed][] and ![Shortcut]",
    "![Duplicate]",
    "![Straße][STRASSE]",
    "![Unresolved ![Visible](missing-inner.svg)][unknown]",
    "",
    " > [hero]: docs/img/hero-light.webp",
    "",
    "[collapsed]: missing-collapsed.svg",
    "[shortcut]: missing-shortcut.svg",
    "[duplicate]: docs/img/hero-light.webp",
    "[DUPLICATE]: missing-duplicate.svg",
    "[straße]: missing-folded.svg",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-collapsed.svg" is not a tracked file',
    'README.md: image target "missing-shortcut.svg" is not a tracked file',
    'README.md: image target "missing-folded.svg" is not a tracked file',
    'README.md: image target "missing-inner.svg" is not a tracked file',
  ]);
});

test("README recognizes GFM autolinks with Unicode hosts outside brackets", () => {
  const readme = [
    "See https://éxample.test/![Example](missing-example.svg)",
    "See www.例え.test/![Example](missing-www-example.svg)",
    "See [https://例え.test/![Real](missing-real.svg)]",
    "See https://。example.test/![Real](missing-punctuation.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
    'README.md: image target "missing-punctuation.svg" is not a tracked file',
  ]);
});

test("README keeps a GFM table pipe escaped by any nonempty run of backslashes", () => {
  const images = Array.from({ length: 5 }, (_, index) => `| ${"\\".repeat(index + 1)}| ![Logo](missing-${index + 1}.svg) |`);
  const readme = ["| Image |", "| --- |", "| | ![Excess](missing-excess.svg) |", ...images].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), images.map((_, index) =>
    `README.md: image target "missing-${index + 1}.svg" is not a tracked file`));
});

test("README trims ASCII padding inside angle destinations before decoding references", () => {
  assert.deepEqual(checked((d) => {
    d.write("docs/img/a&b.svg", "<svg/>");
    d.write("docs/img/\u00a0padded.svg", "<svg/>");
    d.write("README.md", [
      "![Logo](< docs/img/hero-light.webp >)",
      "![Entity](<\tdocs/img/a&amp;b.svg\t>)",
      "![Entity space](< docs/img/&nbsp;padded.svg >)",
      "![Reference][angle]",
      "",
      "[angle]: < docs/img/a&amp;b.svg >",
    ].join("\n"));
  }), []);
});

test("README ends bare destinations at whitespace even with unmatched opening parentheses", () => {
  const readme = [
    "![Logo](assets/a(b.svg ))",
    "![Reference][unbalanced]",
    "",
    '[unbalanced]: assets/r(b.svg "Title"',
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "assets/a(b.svg" is not a tracked file',
    'README.md: image target "assets/r(b.svg" is not a tracked file',
  ]);
});

test("README checks referenced GFM footnotes, including indented continuation blocks", () => {
  const readme = [
    "See the note.[^NOTE] The same note again.[^note]",
    "",
    "[^note]: ![Logo](missing-logo.svg)",
    "",
    "    ![Continuation](missing-continuation.svg)",
    "",
    "    ~~~md",
    "    ![Code](missing-code.svg)",
    "    ~~~",
    "",
    "[^unused]: ![Unused](missing-unused.svg)",
    "",
    "    ![Unused continuation](missing-unused-continuation.svg)",
    "",
    "An entity also makes a footnote reference.[&#94;unused]",
    "",
    "[^unreferenced]: ![Unreferenced](missing-unreferenced.svg)",
    "",
    "![Main](missing-main.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-main.svg" is not a tracked file',
    'README.md: image target "missing-logo.svg" is not a tracked file',
    'README.md: image target "missing-continuation.svg" is not a tracked file',
    'README.md: image target "missing-unused.svg" is not a tracked file',
    'README.md: image target "missing-unused-continuation.svg" is not a tracked file',
  ]);
});

test("README resolves a footnote from the text before its first non-text inline", () => {
  const readme = [
    'See [^note<em>x</em>] and [^note<img src="missing-in-label.svg">].',
    "Also [&#94;code`x`] and [^line",
    "end].",
    "",
    "[^note]: ![Note](missing-note.svg)",
    "",
    "[^code]: ![Code](missing-code.svg)",
    "",
    "[^line]: ![Line](missing-line.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-note.svg" is not a tracked file',
    'README.md: image target "missing-code.svg" is not a tracked file',
    'README.md: image target "missing-line.svg" is not a tracked file',
  ]);
});

test("README follows cmark-gfm type 7 HTML blocks after an unmarked quote line", () => {
  const readme = [
    "> Assets",
    '<img src="docs/img/hero-light.webp">',
    "![Literal](missing-literal.svg)",
    "",
    "![Rendered](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README follows the cmark-gfm type 6 list for search and source tags", () => {
  const readme = [
    "Assets",
    "<search>",
    "![Real](missing-search.svg)",
    "",
    "Assets",
    '<source srcset="docs/img/hero-light.webp">',
    "![Literal](missing-example.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-search.svg" is not a tracked file',
  ]);
});

test("README follows the cmark-gfm limit of 80 backticks in inline code", () => {
  const readme = [
    "Use " + "`".repeat(80) + "![Example](missing-example.svg)" + "`".repeat(80) + " in code.",
    "Use " + "`".repeat(81) + "![Real](missing-real.svg)" + "`".repeat(81) + " as text.",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README caps both block fence lengths at 255", () => {
  for (const char of ["`", "~"]) {
    const readme = [
      char.repeat(256) + "md",
      char.repeat(254),
      "![Example](missing-example.svg)",
      char.repeat(255),
      "![Real](missing-real.svg)",
    ].join("\n");
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "missing-real.svg" is not a tracked file',
    ]);
  }
});

test("README rejects an oversized file before scanning Markdown", () => {
  assert.deepEqual(checked((d) => d.write("README.md", "![Example](missing-example.svg)", 1024 * 1024 + 1)), [
    "README.md: over 1 MB",
  ]);
});

function checkReadmeWithinDeadline(readme, expected) {
  const script = `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { problems } from "./scripts/check-repo.mjs";
    const { readme, expected } = JSON.parse(readFileSync(0, "utf8"));
    const files = ["README.md", "AGENTS.md", "JOURNEYS.md", "QUALITY.md", ".gitleaks.toml"];
    const errors = problems(files, (file) => file === "README.md" ? readme : "",
      (file) => file === "README.md" ? Buffer.byteLength(readme) : 0);
    assert.deepEqual(errors.filter((error) => error.startsWith("README.md: image target")), expected);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: root, input: JSON.stringify({ readme, expected }), timeout: 15000,
  });
}

test("README scans a paragraph full of unclosed inline markup within the test deadline", () => {
  const openers = ["<!--", "<?", "<!A ", "<![CDATA["];
  const readme = openers.map((opener, index) =>
    "Literal " + opener.repeat(50000) + " ![Real](missing-" + index + ".svg)").join("\n\n");
  checkReadmeWithinDeadline(readme, openers.map((_, index) =>
    `README.md: image target "missing-${index}.svg" is not a tracked file`));
});

test("README scans nested footnote candidates within the test deadline", () => {
  const readme = "[^".repeat(50000) + "missing" + "]".repeat(50000) + " ![Real](missing-real.svg)";
  checkReadmeWithinDeadline(readme, ['README.md: image target "missing-real.svg" is not a tracked file']);
});

test("README scans padded HTML image attributes within the test deadline", () => {
  const padding = " ".repeat(200000);
  const readme = 'Inline <img' + padding + 'src' + padding + '=' + padding + '"missing-real.svg"' + padding + '> text.';
  checkReadmeWithinDeadline(readme, ['README.md: image target "missing-real.svg" is not a tracked file']);
});

test("README scans a large comma run within a srcset URL within 15 seconds", () => {
  const readme = '<img srcset="https://example.test/hero.webp?size=' + ",".repeat(500000)
    + '800,,, missing-real.svg 2x">';
  checkReadmeWithinDeadline(readme, ['README.md: image target "missing-real.svg" is not a tracked file']);
});

const missingImage = (path) => `README.md: image target ${JSON.stringify(path)} is not a tracked file`;

const longSpace = " ".repeat(200000);
const longLine = " ".repeat(500000);
const distantFragment = "a" + longLine + "b.svg";
const readmeWhitespaceTimings = {
  "Markdown line splitting": ["\r\n".repeat(250000) + "![Image](missing.svg)", "missing.svg"],
  "inline Markdown link separators": [`![Image](${longSpace}<missing.svg>${longSpace}"Title"${longSpace})`, "missing.svg"],
  "Markdown destination trimming": [`![Image](<${longSpace}missing.svg?a${longLine}b${longSpace}>)`, "missing.svg"],
  "reference destination and title separators": [
    `![Image][ref]\n\n[ref]:${longSpace}<missing.svg>${longSpace}"Title"${longSpace}`, "missing.svg",
  ],
  "reference label trimming": [`![Image][${" ".repeat(450)}ref${" ".repeat(450)}]\n\n[ref]: missing.svg`, "missing.svg"],
  "table row splitting": [`| Header |\n| --- |\n| ![Image](missing.svg) |${longLine}`, "missing.svg"],
  "table cell trimming": [`Header\n-----|\n![Image](missing.svg)${longLine}`, "missing.svg"],
  "HTML src trimming": [`<img src="${longSpace}missing.svg?a${longLine}b${longSpace}">`, "missing.svg"],
  "srcset separator and descriptor scans": [
    `<img srcset="${longSpace},${longSpace}bad.svg${longSpace}(draft,${longSpace}example.svg), missing.svg 2x">`, "missing.svg",
  ],
  "srcset trailing comma trimming": [
    `<img srcset="https://example.test/image.svg${",".repeat(500000)} missing.svg 2x">`, "missing.svg",
  ],
  "image query and fragment splitting": [`![Image](<${distantFragment}#details>)`, distantFragment],
};

for (const [context, [readme, path]] of Object.entries(readmeWhitespaceTimings)) {
  test(`README bounds ${context} to 15 seconds at adversarial length`, () => {
    checkReadmeWithinDeadline(readme, [missingImage(path)]);
  });
}

const whitespaceCases = [
  ["SPACE", " ", true, true, true, true],
  ["TAB", "\t", true, true, true, true],
  ["LF", "\n", true, true, true, false],
  ["VT", "\v", true, false, false, true],
  ["FF", "\f", true, false, true, true],
  ["CR", "\r", true, true, true, false],
  ["NBSP", "\u00a0", false, false, false, false],
  ["EM SPACE", "\u2003", false, false, false, false],
];

for (const [name, ws, scannerSpace, urlSpace, htmlSpace, tableSpace] of whitespaceCases) {
  const lineEnd = ws === "\n" || ws === "\r";
  const normalized = lineEnd ? "\n" : ws;
  const path = "missing.svg";
  const joinedPath = `a${normalized}b.svg`;
  const atEdges = `${normalized}${path}${normalized}`;
  const image = `![Image](${path})`;
  const tag = `<img src="${path}">`;
  const cases = {
    "before an inline Markdown destination": [`![Image](${ws}<${path}>)`, [scannerSpace ? path : `${ws}<${path}>`]],
    "after an inline angle destination": [`![Image](<${path}>${ws})`, scannerSpace ? [path] : []],
    "before an inline title": [`![Image](<${path}>${ws}"Title")`, scannerSpace ? [path] : []],
    "after an inline title": [`![Image](<${path}> "Title"${ws})`, scannerSpace ? [path] : []],
    "between a link URL and an image-like title": [
      `[Link](<page.md>${ws}"${image}")`, scannerSpace ? [] : [path],
    ],
    "inside a bare Markdown destination": [`![Image](${joinedPath})`, urlSpace ? [] : [joinedPath]],
    "inside an angle Markdown destination": [`![Image](<${joinedPath}>)`, lineEnd ? [] : [joinedPath]],
    "at the edges of an angle Markdown destination": [`![Image](<${atEdges}>)`, lineEnd ? [] : [urlSpace ? path : atEdges]],
    "before a reference definition destination": [
      `![Image][ref]\n\n[ref]:${ws}<${path}>`, [urlSpace ? path : `${ws}<${path}>`],
    ],
    "between a reference destination and title": [
      `![Image][ref]\n\n[ref]: <${path}>${ws}"Title"`, urlSpace ? [path] : [],
    ],
    "after a reference definition title": [
      `![Image][ref]\n\n[ref]: <${path}> "Title"${ws}`, urlSpace ? [path] : [],
    ],
    "inside a reference label": [`![Image][a${ws}b]\n\n[a b]: <${path}>`, urlSpace ? [path] : []],
    "inside a CommonMark autolink": [`<s3://example.test/${ws}${image}>`, scannerSpace ? [path] : []],
    "inside a bare GFM autolink": [`https://example.test/${ws}${image}`, urlSpace ? [path] : []],
    "around a GFM table delimiter": [
      `| Header |\n|${ws}---${ws}|\n| text | ${image} |`, tableSpace ? [] : [path],
    ],
    "at a type 1 HTML block boundary": [`<pre${ws}>\n${image}\n</pre>`, scannerSpace ? [] : [path]],
    "at a type 6 HTML block boundary": [`<div${ws}>\n${image}`, scannerSpace ? [] : [path]],
    "at a type 7 HTML end-of-line boundary": [`<span>${ws}${lineEnd ? "" : "\n"}${image}`, htmlSpace ? [] : [path]],
    "after an inline HTML declaration name": [`Text <!NOTE${ws}${tag}>`, scannerSpace ? [] : [path]],
    "at a GFM tag filter boundary": [`<div>\n<script${ws}type=x>\n${tag}\n</script>`, ws === "\f" ? [] : [path]],
    "at a raw-text HTML closing boundary": [
      `Text <script\f>literal </script${ws}> ${tag}`, ws === "\f" ? [path] : [],
    ],
    "after an inline HTML tag name": [`Text <img${ws}src=${path}>`, htmlSpace ? [path] : []],
    "after a raw HTML tag name": [`<div>\n<img${ws}src=${path}>`, htmlSpace ? [path] : []],
    "between inline HTML attributes": [`Text <img alt="x"${ws} src=${path}>`, scannerSpace ? [path] : []],
    "before HTML attribute assignment": [`Text <img src${ws}=${path}>`, htmlSpace ? [path] : []],
    "after HTML attribute assignment": [
      `Text <img src=${ws}${path}>`, [htmlSpace ? path : `${ws}${path}`],
    ],
    "inside an unquoted HTML attribute": [`Text <img src=${joinedPath}>`, [htmlSpace ? "a" : joinedPath]],
    "inside a quoted HTML attribute": [`Text <img src="${joinedPath}">`, [joinedPath]],
    "at the edges of an HTML src": [`Text <img src="${atEdges}">`, [htmlSpace ? path : atEdges]],
    "before a srcset candidate URL": [`<img srcset=",${ws}${path} 2x">`, [htmlSpace ? path : `${ws}${path}`]],
    "inside a srcset candidate URL": [`<img srcset="${joinedPath} 2x">`, htmlSpace ? [] : [joinedPath]],
    "after a srcset URL comma": [
      `<img srcset="first.svg,${ws}${path} 2x">`, htmlSpace ? ["first.svg", path] : [`first.svg,${ws}${path}`],
    ],
    "before a srcset descriptor": [`<img srcset="${path}${ws}2x">`, [htmlSpace ? path : `${path}${ws}2x`]],
    "between srcset descriptors": [`<img srcset="${path} 100w${ws}100h">`, htmlSpace ? [path] : []],
    "inside parentheses in a srcset descriptor": [
      `<img srcset="bad.svg (draft,${ws}phantom.svg), ${path} 2x">`, [path],
    ],
    "after a srcset descriptor": [`<img srcset="${path} 2x${ws}, next.svg">`, htmlSpace ? [path, "next.svg"] : ["next.svg"]],
  };

  test(`README treats ${name} according to each Markdown, HTML, and srcset rule`, () => {
    for (const [context, [readme, paths]] of Object.entries(cases)) {
      const errors = problems(["README.md"], () => readme, () => Buffer.byteLength(readme));
      assert.deepEqual(errors.filter((error) => error.startsWith("README.md: image target")), paths.map(missingImage), context);
    }
  });
}

test("README accepts repeated scanner whitespace across an inline Markdown link", () => {
  const readme = '![Image](\n\v\n<missing.svg>\n\f\n"Title"\n\v\n)';
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [missingImage("missing.svg")]);
});

test("README reads adjacent attributes after a quoted value in raw HTML", () => {
  const readme = '<div>\n<img alt="Image"src="missing.svg"src="ignored.svg">';
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [missingImage("missing.svg")]);
});

test("README checks a missing img srcset candidate alongside a tracked src", () => {
  assert.deepEqual(checked((d) => d.write("README.md",
    '<img src="docs/img/hero-light.webp" srcset="docs/img/missing.webp 2x">\n',
  )), ['README.md: image target "docs/img/missing.webp" is not a tracked file']);
});

test("README accepts a tracked unquoted src containing a non-breaking space", () => {
  const path = "docs/img/brand\u00a0mark.svg";
  assert.deepEqual(checked((d) => {
    d.write(path, "<svg/>");
    d.write("README.md", `<img src=${path}>\n`);
  }), []);
});

test("README preserves non-breaking spaces at the ends of src and within srcset URLs", () => {
  const path = "docs/img/brand\u00a0mark.svg";
  assert.deepEqual(checked((d) => {
    d.write(path, "<svg/>");
    d.write("README.md", [
      '<img src="\u00a0logo.svg\u00a0">',
      `<img srcset="${path} 1x, docs/img/missing.svg 2x">`,
    ].join("\n"));
  }), [
    'README.md: image target "\u00a0logo.svg\u00a0" is not a tracked file',
    'README.md: image target "docs/img/missing.svg" is not a tracked file',
  ]);
});

test("README uses HTML ASCII whitespace at image tag and attribute boundaries", () => {
  const readme = [
    "<div>",
    '<img\u00a0src="missing-tag.svg">',
    '<img alt=logo\u00a0src=missing-attribute.svg src="docs/img/hero-light.webp">',
    "</div>",
    "",
    "Inline <img\fsrc=\fmissing-after-form-feed.svg> image.",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-after-form-feed.svg" is not a tracked file',
  ]);
});

test("README checks inline images accepted by cmark-gfm with vertical tab and multiline whitespace", () => {
  const readme = [
    'Inline <img alt="x"\v src=missing-vertical-tab.svg> text.',
    "Inline <img\n\f\nsrc=missing-multiline.svg> text.",
  ].join("\n\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-vertical-tab.svg" is not a tracked file',
    'README.md: image target "missing-multiline.svg" is not a tracked file',
  ]);
});

test("README ignores literal Markdown in HTML blocks opened with cmark-gfm whitespace", () => {
  const readme = [
    "<div\fclass=x>",
    "![Literal](missing-in-div.svg)",
    "",
    "<span>\f",
    "![Literal](missing-after-span.svg)",
    "",
    "<span>\v",
    "![Rendered](missing-real.svg)",
  ].join("\n");
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

test("README skips an invalid parenthesized srcset descriptor and checks the next candidate", () => {
  const readme = '<img srcset="invalid-candidate.svg (draft, phantom.svg), missing-real.svg 2x">';
  assert.deepEqual(checked((d) => d.write("README.md", readme)), [
    'README.md: image target "missing-real.svg" is not a tracked file',
  ]);
});

for (const comma of ["&#44;", "&#x2c;", "&#X2C;", "&comma;"]) {
  test(`README checks srcset candidates separated by ${comma}`, () => {
    const readme = `<img srcset="docs/img/hero-light.webp 1x${comma} docs/img/missing.webp 2x">\n`;
    assert.deepEqual(checked((d) => d.write("README.md", readme)), [
      'README.md: image target "docs/img/missing.webp" is not a tracked file',
    ]);
  });
}

test("README decodes HTML attributes once before checking their image paths", () => {
  assert.deepEqual(checked((d) => {
    d.write(`docs/img/a&<>'".svg`, "<svg/>");
    d.write("README.md", [
      '<img src="docs&sol;img&sol;a&amp;&lt;&gt;&apos;&quot;.svg">',
      '<img src="docs/img/&amp;amp;.webp">',
      '<source srcset="docs/img/hero-dark.webp&quest;size=1200&comma;800 1x, docs/img/hero-light.webp 2x">',
    ].join("\n"));
  }), ['README.md: image target "docs/img/&amp;.webp" is not a tracked file']);
});

test("README accepts tracked img srcset candidates", () => {
  assert.deepEqual(checked((d) => d.write("README.md",
    '<img SRCSET="docs/img/hero-light.webp?size=1200,800 1x, docs/img/hero-dark.webp 2x" src="docs/img/hero-light.webp">\n',
  )), []);
});

test("a --test-timeout of 2147483647 ms, the most Node takes, passes", () => {
  assert.deepEqual(checked(testTimeout(" --test-timeout=2147483647")), []);
});

test("a --deadline of 2147483647 ms, the most own-tmp takes, passes", () => {
  assert.deepEqual(checked(deadline(" --deadline=2147483647")), []);
});

test("the guarded run the split plants start with passes by itself, and with a second guarded run after it", () => {
  for (const rest of ["", ` && ${GUARDED_RUN}`]) assert.deepEqual(checked(afterGuardedRun(rest)), []);
});

test("a package.json with no scripts passes", () => {
  assert.deepEqual(checked((d) => d.write("fixtures/planted/package.json", "{}")), []);
});

const IMAGES_CAP = 5 * 1024 * 1024;
const fillImages = (over) => (d) => {
  const held = tracked.filter((f) => IMG.has(extname(f).toLowerCase())).reduce((n, f) => n + d.size(f), 0);
  for (let i = 0, left = IMAGES_CAP - held + over; left > 0; i++, left -= 300 * 1024) d.write(`docs/img/planted-${i}.png`, "", Math.min(300 * 1024, left));
};

test("images that add up to the 5 MB cap pass, and one byte more fails on the total", () => {
  assert.deepEqual(checked(fillImages(0)), []);
  const found = checked(fillImages(1));
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^images: \d+ KB total, cap 5 MB$/);
});

const macTest = (change) => (d) => {
  const p = JSON.parse(d.read("mac/package.json"));
  p.scripts.test = change(p.scripts.test);
  d.write("mac/package.json", JSON.stringify(p));
};
const testTimeout = (flag) => macTest((cmd) => cmd.replace(/ --test-timeout=\d+/, flag));
const deadline = (flag) => macTest((cmd) => cmd.replace(/ --deadline=\d+/, flag));
const GUARDED_RUN = "node ../scripts/own-tmp.mjs --deadline=1200000 node --test --test-timeout=300000 a";
const afterGuardedRun = (rest) => macTest(() => GUARDED_RUN + rest);
const NO_TIMEOUT = "mac/package.json: script \"test\" runs node --test without a --test-timeout=";
const NO_DEADLINE = "mac/package.json: script \"test\" runs node --test outside own-tmp.mjs --deadline=";
test("Barkpark endpoints stay in app/src/server", () => {
  const paths = ["/v1/auth/device/start", "/v1/barkparks", "/v1/boards/board/tasks", "/v1/data/query",
    "/v1/embed/canvas", "/v1/me", "/v1/prefs/notes", "/v1/schemas/fixtures", "/v1/tasks"];
  const calls = paths.map((path) => `fetch('${path}')`).join("\n");
  const found = checked((d) => {
    d.write("app/src/routes/planted.ts", calls);
    d.write("app/src/server/planted.ts", calls);
    d.write("app/src/lib/planted.ts", "fetch('/v1/metadata')");
  });
  assert.deepEqual(found.filter((error) => error.startsWith("app/src/")), paths.map((path, i) =>
    `app/src/routes/planted.ts:${i + 1}: Barkpark address "/v1/${path.split("/")[2]}" outside app/src/server/ (see docs/decisions/0003)`));
});

const plants = {
  "word cap": (d) => d.write("README.md", d.read("README.md") + " word".repeat(400)),
  "no picture in a top-level doc": (d) => d.write("docs/NOTES.md", "# Notes\n\nJust words.\n"),
  "image outside reference/ or docs/img/": (d) => d.write("shot.webp", d.read("package.json")),
  "node --test without --test-timeout": [testTimeout(""), NO_TIMEOUT],
  "--test-timeout=0, which is none": [testTimeout(" --test-timeout=0"), NO_TIMEOUT],
  "--test-timeout past 2^31 - 1 ms": [testTimeout(" --test-timeout=2147483648"), NO_TIMEOUT],
  "--test-timeout with a space, not =": [testTimeout(" --test-timeout 300000"), NO_TIMEOUT],
  "--test-timeout with no number": [testTimeout(" --test-timeout="), NO_TIMEOUT],
  "--deadline=0, which is none": [deadline(" --deadline=0"), NO_DEADLINE],
  "--deadline past 2^31 - 1 ms": [deadline(" --deadline=2147483648"), NO_DEADLINE],
  "node --test with no whole-run deadline": [deadline(""), NO_DEADLINE],
  "a second node --test after && without --test-timeout": [afterGuardedRun(" && node --test b"), NO_TIMEOUT],
  "a second node --test after || without --test-timeout": [afterGuardedRun(" || node --test b"), NO_TIMEOUT],
  "a second node --test after ; without --test-timeout": [afterGuardedRun(" ; node --test b"), NO_TIMEOUT],
  "a second node --test after | without --test-timeout": [afterGuardedRun(" | node --test b"), NO_TIMEOUT],
  "a second node --test after & without --test-timeout": [afterGuardedRun(" & node --test b"), NO_TIMEOUT],
  "a second node --test on the next line without --test-timeout": [afterGuardedRun("\nnode --test b"), NO_TIMEOUT],
  "a second node --test after && outside own-tmp.mjs": [afterGuardedRun(" && node --test --test-timeout=300000 b"), NO_DEADLINE],
  "a second node --test after ; outside own-tmp.mjs": [afterGuardedRun(";node --test --test-timeout=300000 b"), NO_DEADLINE],
  "banned dependency": (d) => { const p = JSON.parse(d.read("package.json")); p.dependencies = { next: "1" }; d.write("package.json", JSON.stringify(p)); },
  "secret": (d) => d.write("leak.txt", ["OPENAI", "API", "KEY"].join("_") + "=abc123\n"),
  "a session token in a pack golden": [(d) => { const g = `${PACK_DIR}/goldens/blocks/paragraph.golden.json`; d.write(g, d.read(g).replace("{", `{"note": "${["bp", "sess_"].join("")}${"a".repeat(20)}",`)); }, `${PACK_DIR}/goldens/blocks/paragraph.golden.json: looks like a secret`],
  "an svg that names the pack folder": [(d) => d.write("docs/img/planted.svg", `<svg xmlns="http://www.w3.org/2000/svg">\n<text>${PACK_DIR}/goldens</text>\n</svg>\n`), "docs/img/planted.svg:2: names the pack folder"],
  "a shell script that names the pack folder": [(d) => d.write("scripts/planted.sh", `ls ${PACK_DIR}\n`), "scripts/planted.sh:1: names the pack folder"],
  "a join wrapped one argument per line": [(d) => d.write("scripts/wrapped.test.mjs", `const at = join(\n  root,\n  '${PACK_DIR.split("/")[0]}',\n  '${PACK_DIR.split("/")[1]}',\n  'goldens',\n)\n`), "scripts/wrapped.test.mjs:3: names the pack folder"],
  "the pack folder's parts glued with sep": [(d) => d.write("scripts/sep.test.mjs", `const at = '${PACK_DIR.split("/")[0]}' + sep + '${PACK_DIR.split("/")[1]}'\n`), "scripts/sep.test.mjs:1: names the pack folder"],
  "a test that joins the pack folder's parts": [(d) => d.write("app/scripts/planted.test.ts", `const at = ['${PACK_DIR.split("/").join("', '")}', 'goldens']\n`), "app/scripts/planted.test.ts:1: names the pack folder"],
  "duplicate journey": (d) => d.write("JOURNEYS.md", d.read("JOURNEYS.md") + "| J01 | dup | x |\n"),
  "Barkpark path outside app/src/server": (d) => d.write("app/src/routes/planted.ts", "fetch('/v1/data/query')\n"),
  "Barkpark URL outside app/src/server": (d) => d.write("app/src/lib/planted.ts", "const u = 'https://guerrilla.barkpark.cloud'\n"),
};
for (const [name, planted] of Object.entries(plants)) {
  const [plant, says] = [planted].flat();
  test(`fails on: ${name}`, () => {
    const found = checked(plant);
    assert.ok(found.length > 0, `expected failure for ${name}`);
    if (says) {
      assert.equal(found.length, 1, found.join("\n"));
      assert.equal(found[0].slice(0, says.length), says);
    }
  });
}

test("the pack name finding gives advice the file can follow: an svg is told to take the name out or allow its kind, never to import", () => {
  const [found] = checked((d) => d.write("docs/img/advice.svg", `<svg xmlns="http://www.w3.org/2000/svg">\n<text>${PACK_DIR}</text>\n</svg>\n`));
  assert.equal(found, `docs/img/advice.svg:2: names the pack folder; only scripts/pack-door.mjs may, and this kind of file cannot import it, so take the name out, or add ".svg" to PACK_NAME_KINDS in scripts/pack.mjs with a reason`);
  assert.doesNotMatch(found, /import PACK_DIR/);
});

test("the pack name finding tells a script that can import to take the folder from the door", () => {
  const [found] = checked((d) => d.write("scripts/advice.mjs", `const at = "${PACK_DIR}/goldens";\n`));
  assert.equal(found, "scripts/advice.mjs:1: names the pack folder; only scripts/pack-door.mjs may, so import PACK_DIR, PACK_PATH or the helper from it");
});

test("each kind of file that runs is told the route it can really take, and none is told to allow its kind", () => {
  const advice = {
    "scripts/advice.sh": ["#!/usr/bin/env bash\nls ${PACK}\n", "so take the path from the PACK_DIR environment variable and have the caller read it from scripts/pack-door.mjs, as sync-act.sh does"],
    "scripts/advice-tool": ["#!/usr/bin/env python3\nopen('${PACK}/SOURCE.md')\n", "and this file cannot import it, so take the name out"],
    "scripts/ADVICE.SH": ["ls ${PACK}\n", "so take the path from the PACK_DIR environment variable and have the caller read it from scripts/pack-door.mjs, as sync-act.sh does"],
    "app/src/ui/Advice.jsx": ["export const at = '${PACK}'\n", "so import PACK_DIR, PACK_PATH or the helper from it"],
    "app/advice.json": ['{"at": "${PACK}"}\n', "and this kind of file cannot import it, so take the name out"],
    ".github/workflows/advice.yml": ["on: push\njobs: {a: {runs-on: x, steps: [{run: ls ${PACK}}]}}\n", "so read PACK_DIR from scripts/pack-door.mjs as the door step in sync-pack.yml does"],
  };
  for (const [file, [text, says]] of Object.entries(advice)) {
    const found = checked((d) => d.write(file, text.replaceAll("${PACK}", PACK_DIR)));
    assert.equal(found.length, 1, found.join("\n"));
    assert.equal(found[0].replace(/^[^:]+:\d+: /, ""), `names the pack folder; only scripts/pack-door.mjs may, ${says}`, file);
    assert.doesNotMatch(found[0], /PACK_NAME_KINDS/, file);
  }
});

test("clean copy passes", async () => {
  const r = await clean;
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^check-repo: ok \(\d+ files\)$/m);
});

test("the command reports a missing README decoder alongside other repo problems", async () => {
  const dir = copy([]);
  const [leak, diagnostic] = commandPlants["leak.txt"];
  writeFileSync(join(dir, "leak.txt"), leak);
  writeFileSync(join(dir, "README.md"), "![Missing](/docs/img/missing&period;svg)\n");

  const r = await cli(dir);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^check-repo: \d+ problem\(s\)\n/);
  assert.match(r.stderr, /README\.md: .*entities.*pnpm install --frozen-lockfile/);
  assert.ok(r.stderr.split("\n").includes("  ✗ " + diagnostic), r.stderr);
});

test("the command decodes README images with only root dependencies installed", async () => {
  const dir = copy(["node_modules"]);
  writeFileSync(join(dir, "README.md"), "![Missing](/docs/img/missing&period;svg)\n");

  const r = await cli(dir);
  assert.equal(r.status, 1, r.stdout);
  assert.ok(r.stderr.split("\n").includes('  ✗ README.md: image target "/docs/img/missing.svg" is not a tracked file'), r.stderr);
});

for (const [f, project] of Object.entries(typePlants)) test(`fails on: type error in ${dirname(f)}`, async () => {
  const r = await typed;
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^check-repo: 6 problem\(s\)\n/);
  assert.match(r.stderr, new RegExp(`^  ✗ tsc -p ${project}: ${f.replace(".", "\\.")}\\(1,\\d+\\): error TS2322`, "m"));
});

for (const [f, [, says]] of Object.entries(commandPlants)) test(`the command runs the repo rules: ${f}`, async () => {
  const r = await typed;
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^check-repo: 6 problem\(s\)\n/);
  assert.ok(r.stderr.split("\n").includes(`  ✗ ${says}`), r.stderr);
});

test("the command rejects a README image that exists but is untracked", async () => {
  const dir = copy();
  writeFileSync(join(dir, "docs/img/planted.svg"), "<svg/>\n");
  writeFileSync(join(dir, "README.md"), "![Untracked](docs/img/planted.svg)\n");
  const r = await cli(dir);
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stderr, 'check-repo: 1 problem(s)\n  ✗ README.md: image target "docs/img/planted.svg" is not a tracked file\n');
});
