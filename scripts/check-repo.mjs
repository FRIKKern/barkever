#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { packNameCheck } from "./pack.mjs";
import { secretPatterns } from "./secrets.mjs";

export const IMG = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"]);
const words = (s) => s.replace(/```[\s\S]*?```/g, "").split(/\s+/).filter(Boolean).length;
const appRequire = createRequire(new URL("../app/package.json", import.meta.url));
const { decodeHTMLAttribute } = createRequire(appRequire.resolve("happy-dom"))("entities");

const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/s;
const standaloneBlock = /^ {0,3}#{1,6}(?:[ \t]|$)|^[ \t]*$|^ {0,3}(?:=+|-+|(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*$/;
const rawHtmlEnd = /<\/(?:pre|script|style|textarea)>/i;
const htmlBlocks = [
  { start: /^ {0,3}<(?:script|style|textarea)(?=[ \t>]|$)/i, end: rawHtmlEnd, opaque: true },
  { start: /^ {0,3}<pre(?=[ \t>]|$)/i, end: rawHtmlEnd },
  { start: /^ {0,3}<!--/, end: /-->/, opaque: true },
  { start: /^ {0,3}<\?/, end: /\?>/, opaque: true },
  { start: /^ {0,3}<![a-z]/i, end: />/, opaque: true },
  { start: /^ {0,3}<!\[CDATA\[/, end: /\]\]>/, opaque: true },
  { start: /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t>]|\/>|$)/i },
  { start: /^ {0,3}(?:<\/[a-z][a-z\d-]*[ \t]*>|<(?!(?:pre|script|style|textarea)(?![a-z\d-]))[a-z][a-z\d-]*(?:[ \t]+[a-z_:][a-z\d_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|"[^"]*"|'[^']*'))?)*[ \t]*\/?>)[ \t]*$/i, requiresBlockStart: true },
];
const listItem = /^( {0,3})(?:([*+-])|([0-9]{1,9})([.)]))(?:([ \t]+)(\S.*)|[ \t]*$)/;

function openingHtmlBlock(content, atBlockStart) {
  return htmlBlocks.find((block) => (!block.requiresBlockStart || atBlockStart) && block.start.test(content));
}

function expandIndent(line, column) {
  return line.replace(/^[ \t]+/, (indent) => {
    const end = [...indent].reduce((at, char) => at + (char === "\t" ? 4 - at % 4 : 1), column);
    return " ".repeat(end - column);
  });
}

function stripQuote(content, column) {
  const prefix = content.match(/^ {0,3}>/)?.[0];
  if (!prefix) return;
  const markerEnd = column + prefix.length;
  const rest = expandIndent(content.slice(prefix.length), markerEnd);
  const padding = rest.startsWith(" ") ? 1 : 0;
  return { content: rest.slice(padding), column: markerEnd + padding };
}

function continueContainers(line, containers) {
  let content = expandIndent(line, 0);
  let column = 0;
  let continued = 0;
  for (const { kind, indent } of containers) {
    if (kind === ">") {
      const quote = stripQuote(content, column);
      if (!quote) break;
      ({ content, column } = quote);
    } else {
      if (!content.startsWith(" ".repeat(indent)) && !/^ *$/.test(content)) break;
      content = content.slice(indent);
      column += indent;
    }
    continued++;
  }
  return { content, column, continued };
}

function openingFence(content) {
  const [, marker, info] = content.match(fenceLine) ?? [];
  if (marker && (marker[0] === "~" || !info.includes("`"))) return marker;
  return "";
}

function openingListItem(content, atBlockStart, previousKind) {
  const match = content.match(listItem);
  if (!match || standaloneBlock.test(content)) return;
  const [, , bullet, number, punctuation, , item] = match;
  if (atBlockStart || previousKind === (bullet ?? punctuation) || (item && (bullet || Number(number) === 1))) return match;
}

function startsMarkdownBlock(content, column, previousKind) {
  return standaloneBlock.test(content) || openingFence(content)
    || stripQuote(content, column) || openingListItem(content, false, previousKind);
}

function closingBackticks(content, ticks, offset = 0) {
  const runs = /`+/g;
  runs.lastIndex = offset;
  for (let run; (run = runs.exec(content));) {
    if (run[0] === ticks) return runs.lastIndex;
  }
}

function multilineCodeEnd(lines, index, containers, ticks) {
  for (let next = index + 1; next < lines.length; next++) {
    const { content, column, continued } = continueContainers(lines[next], containers);
    if (openingHtmlBlock(content) || startsMarkdownBlock(content, column, containers[continued]?.kind)) return;
    const end = closingBackticks(content, ticks);
    if (end !== undefined) return { index: next, suffix: content.slice(end) };
    containers = containers.slice(0, continued);
  }
}

function htmlTagAfter(content, tag, continueCodeSpan) {
  const outsideTag = /<!--(?:.*?-->|.*$)|\\[\\`<]|(`+)|(<\/?[a-z][a-z\d-]*)(?=[ \t/>]|$)/gi;
  const insideTag = /[<>"']/g;
  for (let offset = 0; offset < content.length;) {
    if (!tag) {
      outsideTag.lastIndex = offset;
      const start = outsideTag.exec(content);
      if (!start) break;
      offset = outsideTag.lastIndex;
      if (start[2]) tag = ">";
      if (start[1]) {
        const end = closingBackticks(content, start[1], offset);
        if (end !== undefined) offset = end;
        else if (continueCodeSpan?.(start[1])) break;
      }
    } else if (tag === ">") {
      insideTag.lastIndex = offset;
      const end = insideTag.exec(content);
      if (!end) break;
      const [char] = end;
      offset = char === "<" ? end.index : insideTag.lastIndex;
      tag = char === '"' || char === "'" ? char : "";
    } else {
      const end = content.indexOf(tag, offset);
      if (end === -1) break;
      offset = end + 1;
      tag = ">";
    }
  }
  return tag;
}

function delimitReadmeBlocks(readme) {
  let fence = "";
  let htmlBlock;
  let htmlTag = "";
  let codeEnd;
  let quoteDepth = 0;
  const containers = [];
  let afterBlock = true;
  return readme.replaceAll("\0", "\uFFFD").split(/\r\n?|\n/).map((line, index, lines) => {
    let { content, column, continued } = continueContainers(line, containers);
    if (fence && continued === containers.length) {
      const [, marker, info] = content.match(fenceLine) ?? [];
      if (marker?.startsWith(fence) && /^[ \t]*$/.test(info)) fence = "";
      return "\0";
    }
    fence = "";
    const [previousContainer] = containers.splice(continued);
    const endedHtmlBlock = htmlBlock && (previousContainer || (!htmlBlock.end && /^ *$/.test(content)));
    if (endedHtmlBlock) htmlBlock = undefined;
    if (previousContainer || (htmlTag && startsMarkdownBlock(content, column))) htmlTag = "";
    const inAttribute = htmlTag === '"' || htmlTag === "'";

    let openedList = false;
    while (!htmlBlock && !inAttribute) {
      const quote = stripQuote(content, column);
      if (quote) {
        containers.push({ kind: ">" });
        ({ content, column } = quote);
        continue;
      }

      const openedContainer = containers.length > continued;
      const list = openingListItem(content, afterBlock || openedContainer, openedContainer ? undefined : previousContainer?.kind);
      if (!list) break;

      const [, before, bullet, number, punctuation, padding, item] = list;
      const markerWidth = before.length + (bullet?.length ?? number.length + punctuation.length);
      const spaces = expandIndent(padding ?? " ", column + markerWidth);
      const paddingWidth = spaces.length > 4 ? 1 : spaces.length;
      const indent = markerWidth + paddingWidth;
      containers.push({ kind: bullet ?? punctuation, indent });
      column += indent;
      content = spaces.slice(paddingWidth) + (item ?? "");
      openedList = true;
    }

    const openingHtml = !htmlBlock && !inAttribute && openingHtmlBlock(content, afterBlock || containers.length > continued);
    if (openingHtml) htmlBlock = openingHtml;
    if (htmlBlock) {
      const end = htmlBlock.end?.exec(content);
      const text = htmlBlock.opaque ? (end ? content.slice(end.index + end[0].length) : "") : content;
      if (end) htmlBlock = undefined;
      htmlTag = "";
      afterBlock = true;
      return `${openingHtml ? "\0" : ""}${text}${end ? "\0" : ""}`;
    }

    fence = inAttribute ? "" : openingFence(content);
    if (fence) {
      htmlTag = "";
      afterBlock = true;
      return "\0";
    }

    const standalone = !inAttribute && standaloneBlock.test(content);
    if (standalone) htmlTag = "";
    else if (!codeEnd || codeEnd.index === index) {
      const suffix = codeEnd?.suffix ?? content;
      codeEnd = undefined;
      htmlTag = htmlTagAfter(suffix, htmlTag, (ticks) => {
        codeEnd = multilineCodeEnd(lines, index, containers, ticks);
        return codeEnd;
      });
    }
    const depth = containers.filter(({ kind }) => kind === ">").length;
    const startsBlock = endedHtmlBlock || standalone || openedList || depth > quoteDepth;
    if (startsBlock) quoteDepth = depth;
    afterBlock = standalone;
    return `${startsBlock ? "\0" : ""}${line}${standalone ? "\0" : ""}`;
  }).join("\n");
}

function* readmeImageTargets(readme) {
  const inlineLiterals = /(<!--[^\0]*?-->)|<\/?[a-z][a-z\d-]*(?=[\s/>])(?:[^"'<>\0]|"[^"\0]*"|'[^'\0]*')*>|\\[\\`]|(`+)(?!`)[^\0]*?(?<!`)\2(?!`)|`+/gi;
  const text = delimitReadmeBlocks(readme)
    .replace(inlineLiterals, (match, comment, ticks) => comment || ticks ? " " : match)
    .replaceAll("\0", "");
  const tags = /<(img|source)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
  const attributes = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  for (const [, tag, attrs] of text.matchAll(tags)) {
    const wanted = new Set(tag.toLowerCase() === "img" ? ["src", "srcset"] : ["srcset"]);
    for (const [, name, doubleQuoted, singleQuoted, bare] of attrs.matchAll(attributes)) {
      const attribute = name.toLowerCase();
      if (!wanted.delete(attribute)) continue;
      const value = decodeHTMLAttribute(doubleQuoted ?? singleQuoted ?? bare ?? "");
      if (attribute === "src") yield value.trim();
      else {
        for (const [, url] of value.matchAll(/([^\s,]\S*)(?:(?<=,)|[^,]*)/g)) yield url.replace(/,+$/, "");
      }
    }
  }

  const markdownImages = /(?<!\\)(?:\\\\)*!\[(?:\\.|[^[\]\\]|\[[^[\]]*\])*\]\(\s*(?:<([^<>\n]*)>|((?:\\.|[^\s()\\]|\([^()\s]*\))*))(?=\s|\))/g;
  for (const [, angle, bare] of text.matchAll(markdownImages)) {
    yield (angle ?? bare).replace(/\\([!-/:-@[-`{-~])/g, "$1");
  }
}

function trackedImage(target, tracked) {
  try { return tracked.has(posix.normalize(decodeURIComponent(target))); }
  catch { return false; }
}

export function problems(files, read, size, tracked = new Set(files)) {
  const errors = [];
  const fail = (f, msg) => errors.push(`${f}: ${msg}`);
  const caps = { "README.md": 300, "AGENTS.md": 450, "JOURNEYS.md": 500, "QUALITY.md": 500 };
  for (const [f, cap] of Object.entries(caps)) {
    if (!files.includes(f)) { fail(f, "missing"); continue; }
    const n = words(read(f));
    if (n > cap) fail(f, `${n} words, cap ${cap}`);
  }
  for (const f of files.filter((f) => /^docs\/decisions\/\d{4}-.+\.md$/.test(f))) {
    const n = words(read(f));
    if (n > 220) fail(f, `${n} words, cap 220`);
  }

  for (const f of files.filter((f) => f === "README.md" || /^docs\/[^/]+\.md$/.test(f))) {
    const head = read(f).split("\n").slice(0, 25).join("\n");
    if (!/```|!\[|<img|<svg/.test(head)) fail(f, "no diagram or image in the first 25 lines");
  }

  if (files.includes("README.md")) {
    for (const target of readmeImageTargets(read("README.md"))) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(target)) continue;
      const [path] = target.split(/[?#]/, 1);
      if (!trackedImage(path, tracked)) fail("README.md", `image target ${JSON.stringify(path)} is not a tracked file`);
    }
  }

  let imgTotal = 0;
  for (const f of files.filter((f) => IMG.has(extname(f).toLowerCase()))) {
    const bytes = size(f);
    imgTotal += bytes;
    if (f !== "favicon.svg" && !/^(reference|docs\/img)\//.test(f)) fail(f, "images live in reference/ or docs/img/ (run evidence goes on the Barkpark task)");
    if (bytes > 300 * 1024) fail(f, `${Math.round(bytes / 1024)} KB, cap 300 KB`);
  }
  if (imgTotal > 5 * 1024 * 1024) fail("images", `${Math.round(imgTotal / 1024)} KB total, cap 5 MB`);

  for (const f of files) if (size(f) > 1024 * 1024) fail(f, "over 1 MB");

  const MOST_MS = 2147483647;
  const banned = [/^next$/, /^prisma$/, /^@prisma\//, /^pg$/, /^@clerk\//, /^@tiptap\//, /^lexical$/, /^firebase$/, /^mongoose$/, /^@supabase\//];
  for (const f of files.filter((f) => f.endsWith("package.json"))) {
    const pkg = JSON.parse(read(f));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies });
    for (const d of deps) if (banned.some((re) => re.test(d))) fail(f, `banned dependency ${d} (see docs/decisions/0003, 0004)`);
    for (const [name, cmd] of Object.entries(pkg.scripts ?? {}))
      for (const part of cmd.split(/[;&|\n]+/)) {
        if (!/(^|\s)--test(\s|$)/.test(part)) continue;
        if (!(+part.match(/\s--test-timeout=([1-9]\d*)(\s|$)/)?.[1] <= MOST_MS)) fail(f, `script "${name}" runs node --test without a --test-timeout=<1 to ${MOST_MS} ms>, so one hung test hangs the gate`);
        else if (!(+part.match(/own-tmp\.mjs --deadline=([1-9]\d*) /)?.[1] <= MOST_MS)) fail(f, `script "${name}" runs node --test outside own-tmp.mjs --deadline=<1 to ${MOST_MS} ms>, so a child holding stdout hangs the gate`);
      }
  }

  const textFiles = [];
  for (const f of files) {
    const ext = extname(f).toLowerCase();
    if (ext !== ".svg" && IMG.has(ext)) continue;
    textFiles.push(f);
    const text = read(f);
    if (secretPatterns.some((re) => re.test(text))) fail(f, "looks like a secret");
    if ((ext === ".md" || ext === ".svg") && /\/Users\/(?!Shared\/)[\w-][\w.-]*\//.test(text)) fail(f, "hardcoded personal home path");
  }
  errors.push(...packNameCheck(textFiles, read));

  if (files.includes("JOURNEYS.md")) {
    const ids = [...read("JOURNEYS.md").matchAll(/^\| (J\d\d) \|/gm)].map((m) => m[1]);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) fail("JOURNEYS.md", `duplicate ids ${dup.join(", ")}`);
  }

  const bpAddress = [/https?:\/\/[^\s'"`]*barkpark[^\s'"`]*/i, /\/v1\/data\b/];
  for (const f of files.filter((f) => f.startsWith("app/src/") && !f.startsWith("app/src/server/"))) {
    const lines = read(f).split("\n");
    lines.forEach((line, i) => {
      const hit = bpAddress.map((re) => line.match(re)).find(Boolean);
      if (hit) fail(`${f}:${i + 1}`, `Barkpark address "${hit[0]}" outside app/src/server/ (see docs/decisions/0003)`);
    });
  }

  return errors;
}

export function typeErrors(root = ".") {
  const errors = [];
  for (const project of ["app", "mac"]) {
    try { execFileSync(join(root, project, "node_modules/.bin/tsc"), ["--noEmit", "-p", project], { cwd: root, encoding: "utf8" }); }
    catch (e) { for (const line of (e.stdout || e.message).trim().split("\n")) errors.push(`tsc -p ${project}: ${line}`); }
  }
  return errors;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gitFiles = (...args) => execFileSync("git", ["ls-files", "-z", ...args], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .filter((f) => { try { return statSync(f).isFile(); } catch { return false; } });
  const tracked = new Set(gitFiles("--cached"));
  const files = [...new Set([...tracked, ...gitFiles("--others", "--exclude-standard")])];
  const errors = [...problems(files, (f) => readFileSync(f, "utf8"), (f) => statSync(f).size, tracked), ...typeErrors()];
  if (errors.length) {
    console.error(`check-repo: ${errors.length} problem(s)\n` + errors.map((e) => `  ✗ ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(`check-repo: ok (${files.length} files)`);
}
