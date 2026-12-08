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
const { decodeHTMLAttribute, decodeHTMLStrict } = createRequire(appRequire.resolve("happy-dom"))("entities");

const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/s;
const blankLine = /^ *$/;
const atxHeading = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const setextUnderline = /^ {0,3}(?:=+|-+)[ \t]*$/;
const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const tagName = /[a-z][a-z\d-]*/.source;
const tagSpace = /[ \t]*(?:\n[ \t]*)?/.source;
const attributeSpace = /(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)/.source;
const attributeName = /[a-z_:][a-z\d_.:-]*/.source;
const attributeValue = /(?:"[^"]*"|'[^']*'|[^ \t\n"'=<>`]+)/.source;
const attribute = `${attributeName}(?:${tagSpace}=${tagSpace}${attributeValue})?`;
const inlineHtmlTag = new RegExp(`<(?:/(${tagName})${tagSpace}|(${tagName})((?:${attributeSpace}${attribute})*)${tagSpace}/?)>`, "iy");
const commentBlock = { start: /^<!--/, end: /-->/ };
const htmlMarkup = [
  commentBlock,
  { start: /^<\?/, end: /\?>/ },
  { start: /^<![a-z]/i, end: />/ },
  { start: /^<!\[CDATA\[/, end: /\]\]>/ },
];
const htmlBlocks = [
  { start: /^<(?:pre|script|style|textarea)(?=[ \t>]|$)/i, end: /<\/(?:pre|script|style|textarea)>/i },
  ...htmlMarkup,
  { start: /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t>]|\/>|$)/i, endsAtBlank: true },
  { start: new RegExp(`^(?!<(?:pre|script|style|textarea)(?![a-z\\d-]))${inlineHtmlTag.source}[ \\t]*$`, "i"), endsAtBlank: true, requiresBlockStart: true },
];
const listItem = /^( {0,3})(?:([*+-])|([0-9]{1,9})([.)]))(?:([ \t]+)(\S.*)|[ \t]*$)/;
const footnoteDefinition = /^ {0,3}\[\^([^\] \t]+)\]:([ \t]*)/;

function openingHtmlBlock(content, atBlockStart) {
  const source = content.replace(/^ {0,3}/, "");
  return htmlBlocks.find((block) => (!block.requiresBlockStart || atBlockStart) && block.start.test(source));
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
  for (const { kind, indent, footnote } of containers) {
    if (kind === ">") {
      const quote = stripQuote(content, column);
      if (!quote) break;
      ({ content, column } = quote);
    } else {
      const blank = footnote ? line === "" : blankLine.test(content);
      if (!content.startsWith(" ".repeat(indent)) && !blank) break;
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
  if (!match || thematicBreak.test(content) || (!atBlockStart && setextUnderline.test(content))) return;
  const [, , bullet, number, punctuation, , item] = match;
  if (atBlockStart || previousKind === (bullet ?? punctuation) || (item && (bullet || Number(number) === 1))) return match;
}

function closingBackticks(text, ticks, offset) {
  const runs = /`+/g;
  runs.lastIndex = offset;
  for (let run; (run = runs.exec(text));) {
    if (run[0] === ticks) return runs.lastIndex;
  }
}

const rawHtmlTag = /<(\/?)([a-z][a-z\d-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/iy;
const gfmFilteredTag = /^(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)$/i;

function filterHtmlBlock(text) {
  return text.replace(/<\/?([a-z][a-z\d-]*)(?=[ \t\n\v\f\r]|\/?>)/gi,
    (tag, name) => gfmFilteredTag.test(name) ? "&lt;" + tag.slice(1) : tag);
}

function htmlTokenAt(text, start, inline = false) {
  const rest = text.slice(start);
  const emptyComment = /^<!--(?:>|->)/.exec(rest);
  if (emptyComment) return { start, end: start + emptyComment[0].length };
  for (const rule of htmlMarkup) {
    const opener = rule.start.exec(rest);
    if (!opener) continue;
    const tail = rest.slice(opener[0].length);
    const close = rule.end.exec(tail);
    if (!close) return { start, end: text.length, incomplete: true };
    return { start, end: start + opener[0].length + close.index + close[0].length };
  }
  if (inline) {
    inlineHtmlTag.lastIndex = start;
    const tag = inlineHtmlTag.exec(text);
    if (tag) return { start, end: inlineHtmlTag.lastIndex, closing: Boolean(tag[1]), name: (tag[1] ?? tag[2]).toLowerCase(), attributes: tag[3] };
  } else {
    rawHtmlTag.lastIndex = start;
    const tag = rawHtmlTag.exec(text);
    if (tag) return { start, end: rawHtmlTag.lastIndex, closing: Boolean(tag[1]), name: tag[2].toLowerCase(), attributes: tag[3] };
  }
}

function afterHtmlToken(text, token) {
  if (!token.closing && token.name === "plaintext") return text.length;
  if (token.closing || !/^(?:script|style|textarea|title|iframe|xmp|noembed|noframes)$/.test(token.name)) return token.end;
  const close = new RegExp(`</${token.name}(?=[\\s/>])[^>]*>`, "gi");
  close.lastIndex = token.end;
  return close.exec(text) ? close.lastIndex : text.length;
}

function* htmlTokens(text) {
  for (let start = text.indexOf("<"); start !== -1;) {
    const token = htmlTokenAt(text, start);
    if (token) yield token;
    start = text.indexOf("<", token ? afterHtmlToken(text, token) : start + 1);
  }
}

const markdownEscape = /[!-/:-@[-`{-~]/;

function escapesMarkdown(text, index) {
  return text[index] === "\\" && markdownEscape.test(text[index + 1] ?? "");
}

function afterAutolink(text, start) {
  const autolink = /<(?:[a-z][a-z\d+.-]{1,31}:[^\x00-\x20<>]*|[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*)>/iy;
  autolink.lastIndex = start;
  if (autolink.exec(text)) return autolink.lastIndex;
}

function isGfmHostCharacter(bytes, index) {
  const byte = bytes[index];
  if (byte === undefined || (byte & 0xc0) === 0x80) return false;
  const char = byte < 128 ? String.fromCharCode(byte)
    : String.fromCodePoint(bytes.toString("utf8", index, index + 4).codePointAt(0));
  return !markdownEscape.test(char) && !/[\p{P}\p{Zs}\t\n\f\r]/u.test(char);
}

function isGfmDomain(bytes, www) {
  if (!isGfmHostCharacter(bytes, 0)) return false;
  let dots = 0;
  let previousUnderscore = false;
  let underscore = false;
  for (let index = 1; index < bytes.length - 1; index++) {
    if (bytes[index] === 92 && index < bytes.length - 2) index++;
    if (bytes[index] === 95) underscore = true;
    else if (bytes[index] === 46) {
      dots++;
      previousUnderscore = underscore;
      underscore = false;
    } else if (bytes[index] !== 45 && !isGfmHostCharacter(bytes, index)) break;
  }
  return (!www || dots > 0) && (dots > 10 || (!previousUnderscore && !underscore));
}

function gfmUrlEnd(text, start, end) {
  let balance = 0;
  for (let index = start; index < end; index++) {
    if (text[index] === "(") balance++;
    else if (text[index] === ")") balance--;
  }
  while (end > start) {
    const char = text[end - 1];
    if (char === ")" && balance < 0) {
      balance++;
      end--;
    } else if (char === ";") {
      const entity = /&[a-z]+;$/i.exec(text.slice(start, end));
      end -= entity?.[0].length ?? 1;
    } else if (/[?!.,:*_~'"]/.test(char)) end--;
    else break;
  }
  return end;
}

function afterGfmUrl(text, start, prefix) {
  const www = prefix === "www.";
  const before = text[start - 1] ?? "";
  if (www ? (before && !/[ \t\n\r*_~(]/.test(before)) : /[a-z]/i.test(before)) return;
  const domainStart = www ? start : start + prefix.length;
  const path = /[^ \t\n\r<]*/y;
  path.lastIndex = domainStart;
  path.exec(text);
  const end = path.lastIndex;
  if (end === domainStart) return;
  const domain = Buffer.from(text.slice(domainStart, end + Number(end < text.length)));
  if (isGfmDomain(domain, www)) return gfmUrlEnd(text, start, end);
}

function decodeMarkdownReference(match, numeric) {
  if (!numeric) return decodeHTMLStrict(match);
  const code = Number(numeric[0].toLowerCase() === "x" ? "0" + numeric : numeric);
  if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD";
  return String.fromCodePoint(code);
}

function decodeMarkdownDestination(text) {
  return text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "")
    .replace(/&(?:#([0-9]{1,7}|x[0-9a-f]{1,6})|[a-z][a-z\d]*);/gi, decodeMarkdownReference)
    .replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function footnoteReferenceLabel(text) {
  if (text.startsWith("^") && text.length > 1) return normalizeReference(text.slice(1));
}

function afterLinkSpace(text, start) {
  const spacing = /[ \t]*(?:\n[ \t]*)?/y;
  spacing.lastIndex = start;
  spacing.exec(text);
  return spacing.lastIndex;
}

function closingDelimiter(text, start, close, forbidden) {
  for (let index = start + 1; index < text.length; index++) {
    if (escapesMarkdown(text, index)) index++;
    else if (text[index] === close) return index;
    else if (forbidden.includes(text[index])) return;
  }
}

function bareDestinationEnd(text, start) {
  let depth = 0;
  let index = start;
  for (; index < text.length; index++) {
    const char = text[index];
    if (/[\x00-\x20\x7f]/.test(char)) break;
    if (escapesMarkdown(text, index)) index++;
    else if (char === "(") depth++;
    else if (char === ")") {
      if (!depth) break;
      depth--;
    }
  }
  if (!depth) return index;
}

function linkDestinationAt(text, start) {
  const angle = text[start] === "<";
  const last = angle ? closingDelimiter(text, start, ">", "<\n") : bareDestinationEnd(text, start);
  if (last === undefined) return;
  return { target: text.slice(start + Number(angle), last), end: last + Number(angle) };
}

function linkTitleEnd(text, start) {
  const delimiter = text[start];
  if (delimiter !== '"' && delimiter !== "'" && delimiter !== "(") return;
  const end = closingDelimiter(text, start, delimiter === "(" ? ")" : delimiter, delimiter === "(" ? "(" : "");
  if (end !== undefined) return end + 1;
}

function inlineLinkDestination(text, opening) {
  if (text[opening] !== "(") return;
  const destination = linkDestinationAt(text, afterLinkSpace(text, opening + 1));
  if (!destination) return;
  const next = afterLinkSpace(text, destination.end);
  if (text[next] === ")") return { target: destination.target, end: next + 1 };
  if (next === destination.end) return;

  const titleEnd = linkTitleEnd(text, next);
  if (titleEnd === undefined) return;
  const close = afterLinkSpace(text, titleEnd);
  if (text[close] === ")") return { target: destination.target, end: close + 1 };
}

function afterDefinitionLine(text, start) {
  const ending = /[ \t]*(?:\n|$)/y;
  ending.lastIndex = start;
  if (ending.exec(text)) return ending.lastIndex;
}

function referenceLabelAt(text, start) {
  const label = /\[((?:\\[\\[\]]|[^[\]\\]|\\(?![\\[\]]))*)\]/y;
  label.lastIndex = start;
  const match = label.exec(text);
  if (match && Buffer.byteLength(match[1]) <= 999) return { label: match[1], end: label.lastIndex };
}

function normalizeReference(label) {
  const folded = Array.from(label, (char) => {
    if (char === "ı") return char;
    if (char === "ẞ") return "ss";
    return char.toUpperCase().toLowerCase();
  }).join("");
  return folded.replace(/[ \t\n\r]+/g, " ").replace(/^ | $/g, "");
}

function referenceDefinitionAt(text, start) {
  const indent = / */y;
  indent.lastIndex = start;
  indent.exec(text);
  if (indent.lastIndex - start > 3) return;
  const reference = referenceLabelAt(text, indent.lastIndex);
  if (!reference || text[reference.end] !== ":") return;
  const label = normalizeReference(reference.label);
  if (!label) return;

  const destinationStart = afterLinkSpace(text, reference.end + 1);
  const destination = linkDestinationAt(text, destinationStart);
  if (!destination || destination.end === destinationStart) return;
  const titleStart = afterLinkSpace(text, destination.end);
  if (titleStart > destination.end) {
    const titleEnd = linkTitleEnd(text, titleStart);
    if (titleEnd !== undefined) {
      const end = afterDefinitionLine(text, titleEnd);
      if (end !== undefined) return { label, target: destination.target, end };
    }
  }
  const end = afterDefinitionLine(text, destination.end);
  if (end !== undefined) return { label, target: destination.target, end };
}

function withoutReferenceDefinitions(text, references) {
  let start = 0;
  for (let definition; (definition = referenceDefinitionAt(text, start));) {
    if (!references.has(definition.label)) references.set(definition.label, definition.target);
    start = definition.end;
  }
  return text.slice(start);
}

function referenceDestination(text, closer, opener, references) {
  const explicit = referenceLabelAt(text, closer + 1);
  let label = explicit ? normalizeReference(explicit.label) : "";
  if (!label) {
    if (opener.bracketAfter) return;
    const description = text.slice(opener.labelStart, closer);
    if (Buffer.byteLength(description) > 999) return;
    label = normalizeReference(description);
  }
  if (references.has(label)) return { target: references.get(label), end: explicit?.end ?? closer + 1 };
}

function deactivateLinkOpeners(brackets) {
  for (let index = brackets.length - 1; index >= 0; index--) {
    const opener = brackets[index];
    if (opener.image) continue;
    if (!opener.active) break;
    opener.active = false;
  }
}

function markdownTokens(text, references) {
  const markers = /\\[!-/:-@[-`{-~]|`+|(?:https?|ftp):\/\/|www\.|!?\[|[<\]]/gi;
  const brackets = [];
  const tokens = [];
  for (let marker; (marker = markers.exec(text));) {
    if (marker[0][0] === "`") {
      const end = closingBackticks(text, marker[0], markers.lastIndex);
      if (end !== undefined) markers.lastIndex = end;
    } else if (marker[0] === "<") {
      const autolinkEnd = afterAutolink(text, marker.index);
      if (autolinkEnd !== undefined) {
        markers.lastIndex = autolinkEnd;
        continue;
      }
      const token = htmlTokenAt(text, marker.index, true);
      if (!token || token.incomplete) continue;
      tokens.push(token);
      markers.lastIndex = token.end;
    } else if (marker[0] === "[" || marker[0] === "![") {
      const enclosing = brackets.at(-1);
      if (enclosing) enclosing.bracketAfter = true;
      brackets.push({
        image: marker[0] === "![" && text[markers.lastIndex] !== "^",
        active: true,
        bracketAfter: false,
        labelStart: markers.lastIndex,
        tokenStart: tokens.length,
      });
    } else if (marker[0] === "]") {
      const opener = brackets.pop();
      if (!opener?.active) continue;
      const link = inlineLinkDestination(text, markers.lastIndex)
        ?? referenceDestination(text, marker.index, opener, references);
      if (!link) {
        const footnote = footnoteReferenceLabel(text.slice(opener.labelStart, marker.index));
        if (footnote) {
          tokens.length = opener.tokenStart;
          tokens.push({ footnote });
        }
        continue;
      }
      markers.lastIndex = link.end;
      if (opener.image) {
        const notesInDescription = tokens.splice(opener.tokenStart).filter((token) => token.footnote);
        tokens.push(...notesInDescription);
        tokens.push({ target: decodeMarkdownDestination(link.target) });
      } else deactivateLinkOpeners(brackets);
    } else if (!brackets.length && (marker[0] === "www." || /^(?:https?|ftp):\/\/$/i.test(marker[0]))) {
      const end = afterGfmUrl(text, marker.index, marker[0]);
      if (end !== undefined) markers.lastIndex = end;
    }
  }
  return tokens;
}

function tableRow(line) {
  const content = line.trim();
  const cells = [];
  let start = 0;
  for (const marker of content.matchAll(/\\\||\|/g)) {
    if (marker[0] !== "|") continue;
    if (marker.index) cells.push(content.slice(start, marker.index));
    start = marker.index + 1;
  }
  if (start < content.length || !start) cells.push(content.slice(start));
  return cells.map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function tableHeader(header, delimiter) {
  if (!header || delimiter.startsWith("    ") || !/^[ \t|:-]+$/.test(delimiter)) return;
  const row = tableRow(header);
  const rules = tableRow(delimiter);
  if (row.length && row.length === rules.length && rules.every((cell) => /^:?-+:?$/.test(cell))) return row;
}

function* readmeBlocks(readme, references, footnotes) {
  const lines = readme.replaceAll("\0", "\uFFFD").split(/\r\n?|\n/);
  const containers = [];
  let paragraph = [];
  let paragraphFootnote;
  let htmlBlock;
  let htmlLines = [];
  let htmlFootnote;
  let fence = "";
  let indentedCode = false;
  let tableColumns = 0;

  for (const line of lines) {
    let { content, column, continued } = continueContainers(line, containers);
    const sameContainer = continued === containers.length;

    if (fence && sameContainer) {
      const [, marker, info] = content.match(fenceLine) ?? [];
      if (marker?.startsWith(fence) && /^[ \t]*$/.test(info)) fence = "";
      continue;
    }
    fence = "";

    if (indentedCode && sameContainer && (blankLine.test(content) || content.startsWith("    "))) continue;
    indentedCode = false;

    if (htmlLines.length && (!sameContainer || (htmlBlock?.endsAtBlank && blankLine.test(content)))) {
      yield { html: true, text: htmlLines.join("\n"), footnote: htmlFootnote };
      htmlBlock = undefined;
      htmlLines = [];
    }

    const endedContainers = containers.splice(continued);
    // cmark-gfm allows a type 7 HTML block to interrupt a quote when its next line omits the quote marker.
    const atBlockStart = !paragraph.length || !sameContainer;
    while (!htmlBlock) {
      const quote = stripQuote(content, column);
      if (quote) {
        containers.push({ kind: ">" });
        ({ content, column } = quote);
        continue;
      }

      const note = footnoteDefinition.exec(content);
      if (note) {
        const label = normalizeReference(note[1]);
        const footnote = [];
        if (!footnotes.has(label)) footnotes.set(label, footnote);
        const markerEnd = column + note[0].length - note[2].length;
        column = markerEnd + expandIndent(note[2], markerEnd).length;
        content = content.slice(note[0].length);
        containers.push({ kind: "footnote", indent: 4, footnote });
        continue;
      }

      const openedContainer = containers.length > continued;
      const previousKind = openedContainer ? undefined : endedContainers[0]?.kind;
      const itemStart = openingListItem(content, atBlockStart || openedContainer, previousKind);
      if (!itemStart) break;

      const [, before, bullet, number, punctuation, padding, item] = itemStart;
      const markerWidth = before.length + (bullet?.length ?? number.length + punctuation.length);
      const spaces = expandIndent(padding ?? " ", column + markerWidth);
      const paddingWidth = spaces.length > 4 ? 1 : spaces.length;
      const indent = markerWidth + paddingWidth;
      containers.push({ kind: bullet ?? punctuation, indent });
      column += indent;
      content = spaces.slice(paddingWidth) + (item ?? "");
    }

    const footnote = containers.findLast((container) => container.footnote)?.footnote;
    const openedContainer = containers.length > continued;
    if (!htmlBlock) {
      fence = openingFence(content);
      htmlBlock = openingHtmlBlock(content, atBlockStart || openedContainer);
    }

    const standalone = blankLine.test(content) || atxHeading.test(content) || thematicBreak.test(content)
      || (paragraph.length && sameContainer && !openedContainer && setextUnderline.test(content));
    if (htmlLines.length && (!htmlBlock || htmlFootnote !== footnote)) {
      yield { html: true, text: htmlLines.join("\n"), footnote: htmlFootnote };
      htmlLines = [];
    }
    const cells = tableColumns && sameContainer && !openedContainer && !htmlBlock && !fence
      && !standalone && !content.startsWith("    ") ? tableRow(content) : [];
    if (cells.length) {
      for (const text of cells.slice(0, tableColumns)) yield { text, footnote };
      continue;
    }
    tableColumns = 0;
    const header = sameContainer && !openedContainer && !htmlBlock && !fence && !standalone
      && tableHeader(paragraph.at(-1), content);
    if (header) {
      paragraph.pop();
      if (paragraph.length) yield { text: withoutReferenceDefinitions(paragraph.join("\n"), references), footnote: paragraphFootnote };
      paragraph = [];
      tableColumns = header.length;
      for (const text of header) yield { text, footnote };
      continue;
    }
    if (paragraph.length && (openedContainer || htmlBlock || fence || standalone)) {
      yield { text: withoutReferenceDefinitions(paragraph.join("\n"), references), footnote: paragraphFootnote };
      paragraph = [];
    }

    if (htmlBlock) {
      htmlFootnote = footnote;
      htmlLines.push(content);
      if (htmlBlock.end?.test(content)) htmlBlock = undefined;
      continue;
    }
    if (fence || blankLine.test(content)) continue;
    if (!paragraph.length && content.startsWith("    ")) {
      indentedCode = true;
      continue;
    }
    if (standalone) {
      yield { text: content, footnote };
      continue;
    }
    if (paragraph.length) containers.push(...endedContainers);
    else paragraphFootnote = footnote;
    paragraph.push(content);
  }

  if (htmlLines.length) yield { html: true, text: htmlLines.join("\n"), footnote: htmlFootnote };
  if (paragraph.length) yield { text: withoutReferenceDefinitions(paragraph.join("\n"), references), footnote: paragraphFootnote };
}

function* htmlImageTargets(token) {
  if (token.closing || (token.name !== "img" && token.name !== "source")) return;
  const attributes = /\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  const wanted = new Set(token.name === "img" ? ["src", "srcset"] : ["srcset"]);
  for (const [, name, doubleQuoted, singleQuoted, bare] of token.attributes.matchAll(attributes)) {
    const attribute = name.toLowerCase();
    if (!wanted.delete(attribute)) continue;
    const value = decodeHTMLAttribute(doubleQuoted ?? singleQuoted ?? bare ?? "");
    if (attribute === "src") yield value.trim();
    else {
      for (const [, url] of value.matchAll(/([^\s,]\S*)(?:(?<=,)|[^,]*)/g)) yield url.replace(/,+$/, "");
    }
  }
}

function* readmeImageTargets(readme) {
  const references = new Map();
  const footnotes = new Map();
  const blocks = [...readmeBlocks(readme, references, footnotes)];
  const body = [];
  const usedFootnotes = new Set();
  for (const { html, text, footnote } of blocks) {
    const output = footnote ?? body;
    if (html) output.push({ markup: filterHtmlBlock(text) });
    else for (const token of markdownTokens(text, references)) {
      if (token.footnote) usedFootnotes.add(token.footnote);
      else if (token.target !== undefined) output.push(token);
      else {
        const markup = text.slice(token.start, token.end);
        output.push({ markup: gfmFilteredTag.test(token.name) ? "&lt;" + markup.slice(1) : markup });
      }
    }
  }

  const fragments = [];
  const inlineImages = new Map();
  let offset = 0;
  const append = (fragment) => {
    fragments.push(fragment, "\n");
    offset += fragment.length + 1;
  };
  const rendered = [body];
  for (const label of usedFootnotes) {
    const note = footnotes.get(label);
    if (note) rendered.push(note);
  }
  for (const section of rendered) {
    for (const { markup, target } of section) {
      if (target === undefined) append(markup);
      else {
        inlineImages.set(offset, target);
        append("<img>");
      }
    }
  }
  const markdownImages = [];
  for (const token of htmlTokens(fragments.join(""))) {
    if (inlineImages.has(token.start)) markdownImages.push(inlineImages.get(token.start));
    else yield* htmlImageTargets(token);
  }
  yield* markdownImages;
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
