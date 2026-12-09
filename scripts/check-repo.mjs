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
const maxFenceLength = 255;
const blankLine = /^ *$/;
const atxHeading = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const setextUnderline = /^ {0,3}(?:=+|-+)[ \t]*$/;
const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const tagName = /[a-z][a-z\d-]*/.source;
const htmlWhitespace = String.raw` \t\n\f\r`;
const htmlSpace = `[${htmlWhitespace}]`;
const markdownWhitespace = String.raw` \t\n\v\f\r`;
const markdownSpace = `[${markdownWhitespace}]`;
const attributeName = /[a-z_:][a-z\d_.:-]*/.source;
const attributeValue = /(?:"[^"\0]*"|'[^'\0]*'|[^ \t\n\v\f\r"'=<>`\0]+)/.source;
const inlineAttribute = new RegExp(`${markdownSpace}+${attributeName}(?:${markdownSpace}*=${markdownSpace}*${attributeValue})?`, "iy");
const inlineTagClose = new RegExp(`${markdownSpace}*/?>`, "y");
const inlineClosingTagEnd = new RegExp(`${markdownSpace}*>`, "y");
const commentBlock = { start: /^<!--/, end: /-->/ };
const declarationBlock = { start: /^<![a-z]/i, end: />/ };
const inlineDeclaration = /<![A-Z]+[ \t\n\v\f\r]/y;
const htmlMarkup = [
  commentBlock,
  { start: /^<\?/, end: /\?>/ },
  declarationBlock,
  { start: /^<!\[CDATA\[/, end: /\]\]>/ },
];
const htmlBlocks = [
  { start: /^<(?:pre|script|style|textarea)(?=[ \t\n\v\f\r>]|$)/i, end: /<\/(?:pre|script|style|textarea)>/i },
  ...htmlMarkup,
  { start: /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|title|summary|table|tbody|td|tfoot|th|thead|tr|track|ul)(?=[ \t\n\v\f\r>]|\/>|$)/i, endsAtBlank: true },
];
const standaloneHtmlBlock = { endsAtBlank: true };
const listItem = /^( {0,3})(?:([*+-])|([0-9]{1,9})([.)]))(?:([ \t]+)(\S.*)|[ \t]*$)/;
const footnoteDefinition = /^ {0,3}\[\^([^\] \t]+)\]:([ \t]*)/;

function openingHtmlBlock(content, atBlockStart) {
  const source = content.replace(/^ {0,3}/, "");
  const block = htmlBlocks.find(({ start }) => start.test(source));
  if (block || !atBlockStart || !source.startsWith("<")) return block;
  const token = htmlTokenAt(source, 0, { inline: true, tagEnds: new Map() });
  if (token?.name && /^[ \t\f]*$/.test(source.slice(token.end))) return standaloneHtmlBlock;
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
  if (marker && (marker[0] === "~" || !info.includes("`"))) return marker.slice(0, maxFenceLength);
  return "";
}

function openingListItem(content, atBlockStart, previousKind) {
  const match = content.match(listItem);
  if (!match || thematicBreak.test(content) || (!atBlockStart && setextUnderline.test(content))) return;
  const [, , bullet, number, punctuation, , item] = match;
  if (atBlockStart || previousKind === (bullet ?? punctuation) || (item && (bullet || Number(number) === 1))) return match;
}

function backtickClosers(text) {
  const maxBackticks = 80;
  const ends = [];
  const next = new Uint32Array(maxBackticks + 1);
  for (const run of text.matchAll(/`+/g)) {
    const length = run[0].length;
    if (length <= maxBackticks) (ends[length] ??= []).push(run.index + length);
  }
  return (length, offset) => {
    const candidates = ends[length];
    if (!candidates) return;
    while (candidates[next[length]] <= offset) next[length]++;
    return candidates[next[length]];
  };
}

const htmlTagBoundary = `(?=[${htmlWhitespace}/>])`;
const htmlTagPrefix = new RegExp(`<(/?)(${tagName})${htmlTagBoundary}`, "iy");
const inlineTagPrefix = new RegExp(`<(/?)(${tagName})(?=[${markdownWhitespace}/>])`, "iy");
const rawTagDelimiter = /[<>"']/g;
const gfmFilteredTag = /^(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)$/i;

function filterHtmlBlock(text) {
  return text.replace(/<\/?([a-z][a-z\d-]*)(?=[ \t\n\v\f\r]|\/?>)/gi,
    (tag, name) => gfmFilteredTag.test(name) ? "&lt;" + tag.slice(1) : tag);
}

function htmlTagEnd(text, start, scan) {
  const visited = [];
  let offset = start;
  let end;
  while (!scan.tagEnds.has(offset)) {
    visited.push(offset);
    if (scan.inline) {
      inlineTagClose.lastIndex = offset;
      if (inlineTagClose.exec(text)) {
        end = inlineTagClose.lastIndex;
        break;
      }
      inlineAttribute.lastIndex = offset;
      if (!inlineAttribute.exec(text)) break;
      offset = inlineAttribute.lastIndex;
    } else {
      rawTagDelimiter.lastIndex = offset;
      const delimiter = rawTagDelimiter.exec(text);
      if (!delimiter || delimiter[0] === "<") break;
      if (delimiter[0] === ">") {
        end = rawTagDelimiter.lastIndex;
        break;
      }
      const close = text.indexOf(delimiter[0], rawTagDelimiter.lastIndex);
      if (close === -1) break;
      offset = close + 1;
    }
  }
  if (scan.tagEnds.has(offset)) end = scan.tagEnds.get(offset);
  for (const position of visited) scan.tagEnds.set(position, end);
  return end;
}

function htmlTokenAt(text, start, scan) {
  const prefix = text.slice(start, start + 9);
  if (prefix.startsWith("<!") && scan.missingMarkup?.has(commentBlock)) return;
  const emptyComment = /^<!--(?:>|->)/.exec(prefix);
  if (emptyComment) return { start, end: start + emptyComment[0].length };
  for (const rule of htmlMarkup) {
    const opener = rule.start.exec(prefix);
    if (!opener) continue;
    if (scan.missingMarkup?.has(rule)) return;
    let tailStart = start + opener[0].length;
    if (scan.inline && rule === declarationBlock) {
      inlineDeclaration.lastIndex = start;
      if (!inlineDeclaration.exec(text)) return;
      tailStart = inlineDeclaration.lastIndex;
    }
    const tail = text.slice(tailStart);
    const close = rule.end.exec(tail);
    if (!close) {
      scan.missingMarkup?.add(rule);
      return { start, end: text.length, incomplete: true };
    }
    return { start, end: tailStart + close.index + close[0].length };
  }
  const tagPrefix = scan.inline ? inlineTagPrefix : htmlTagPrefix;
  tagPrefix.lastIndex = start;
  const tag = tagPrefix.exec(text);
  if (!tag) return;
  const attributesStart = tagPrefix.lastIndex;
  const closing = Boolean(tag[1]);
  let end;
  if (scan.inline && closing) {
    inlineClosingTagEnd.lastIndex = attributesStart;
    if (inlineClosingTagEnd.exec(text)) end = inlineClosingTagEnd.lastIndex;
  } else {
    end = htmlTagEnd(text, attributesStart, scan);
  }
  if (end !== undefined) return { start, end, closing, name: tag[2].toLowerCase(), attributes: text.slice(attributesStart, end - 1) };
}

function afterHtmlToken(text, token) {
  if (!token.closing && token.name === "plaintext") return text.length;
  if (token.closing || !/^(?:script|style|textarea|title|iframe|xmp|noembed|noframes)$/.test(token.name)) return token.end;
  const close = new RegExp(`</${token.name}${htmlTagBoundary}[^>]*>`, "gi");
  close.lastIndex = token.end;
  return close.exec(text) ? close.lastIndex : text.length;
}

function* htmlTokens(text) {
  const scan = { tagEnds: new Map() };
  for (let start = text.indexOf("<"); start !== -1;) {
    const token = htmlTokenAt(text, start, scan);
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

function isGfmHostCharacter(text, index) {
  const code = text.codePointAt(index);
  if (code === undefined) return false;
  const char = String.fromCodePoint(code);
  return !markdownEscape.test(char) && !/[\p{P}\p{Zs}\t\n\f\r]/u.test(char);
}

function isGfmDomain(text, start, www) {
  if (!isGfmHostCharacter(text, start)) return false;
  if (text.charCodeAt(start) > 127) return !www;
  let dots = 0;
  let previousUnderscore = false;
  let underscore = false;
  for (let index = start + 1; index < text.length - 1; index++) {
    if (text[index] === "\\" && index < text.length - 2) index++;
    if (text[index] === "_") underscore = true;
    else if (text[index] === ".") {
      dots++;
      previousUnderscore = underscore;
      underscore = false;
    } else if (text[index] !== "-" && (!isGfmHostCharacter(text, index) || text.charCodeAt(index) > 127)) break;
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
      let entity = end - 1;
      while (entity > start && /[a-z]/i.test(text[entity - 1])) entity--;
      end = entity < end - 1 && text[entity - 1] === "&" ? entity - 1 : end - 1;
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
  if (!isGfmDomain(text, domainStart, www)) return;
  const path = /[^ \t\n\r<]*/y;
  path.lastIndex = domainStart;
  path.exec(text);
  return gfmUrlEnd(text, start, path.lastIndex);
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

const footnoteCaret = /(?:\^|\\\^|&(?:#([0-9]{1,7}|x[0-9a-f]{1,6})|[a-z][a-z\d]{0,31});)/iy;

function footnoteReferenceLabel(text, start, textEnd, closer) {
  footnoteCaret.lastIndex = start;
  const caret = footnoteCaret.exec(text);
  if (!caret || footnoteCaret.lastIndex > textEnd || footnoteCaret.lastIndex === closer) return;
  if (caret[0][0] === "&" && decodeMarkdownReference(caret[0], caret[1]) !== "^") return;
  const label = text.slice(footnoteCaret.lastIndex, textEnd);
  const decoded = label.replace(/\\([!-/:-@[-`{-~])|&(?:#([0-9]{1,7}|x[0-9a-f]{1,6})|[a-z][a-z\d]*);/gi,
    (match, escaped, numeric) => escaped ?? decodeMarkdownReference(match, numeric));
  return normalizeReference(decoded);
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
    if (/[ \t\n\r\f]/.test(char)) return index === start ? undefined : index;
    if (escapesMarkdown(text, index)) index++;
    else if (char === "(") {
      if (++depth > 32) return;
    }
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

function markdownTokens(text, references) {
  const markers = /\\[!-/:-@[-`{-~\n]|`+|(?:https?|ftp):\/\/|www\.|!?\[|[<\]\n]/gi;
  const closingBackticks = backtickClosers(text);
  const html = { inline: true, tagEnds: new Map(), missingMarkup: new Set() };
  const brackets = [];
  let noLinkOpeners = false;
  const notes = [];
  const tokens = [];
  const markNonText = (offset) => {
    const opener = brackets.at(-1);
    if (opener) opener.textEnd ??= offset;
  };

  for (let marker; (marker = markers.exec(text));) {
    if (marker[0][0] === "`") {
      const end = closingBackticks(marker[0].length, markers.lastIndex);
      if (end !== undefined) {
        markNonText(marker.index);
        markers.lastIndex = end;
      }
    } else if (marker[0].endsWith("\n")) {
      markNonText(marker.index);
    } else if (marker[0] === "<") {
      const autolinkEnd = afterAutolink(text, marker.index);
      if (autolinkEnd !== undefined) {
        markNonText(marker.index);
        markers.lastIndex = autolinkEnd;
        continue;
      }
      const token = htmlTokenAt(text, marker.index, html);
      if (!token || token.incomplete) continue;
      markNonText(marker.index);
      tokens.push(token);
      markers.lastIndex = token.end;
    } else if (marker[0] === "[" || marker[0] === "![") {
      const enclosing = brackets.at(-1);
      if (enclosing) enclosing.bracketAfter = true;
      const image = marker[0] === "![" && text[markers.lastIndex] !== "^";
      brackets.push({
        image,
        start: markers.lastIndex - (image ? 2 : 1),
        bracketAfter: false,
        labelStart: markers.lastIndex,
        textEnd: undefined,
        tokenStart: tokens.length,
        noteStart: notes.length,
      });
      if (!image) noLinkOpeners = false;
    } else if (marker[0] === "]") {
      const opener = brackets.pop();
      if (!opener) continue;
      if (noLinkOpeners && !opener.image) {
        markNonText(opener.textEnd);
        continue;
      }
      const link = inlineLinkDestination(text, markers.lastIndex)
        ?? referenceDestination(text, marker.index, opener, references);
      if (!link) {
        const footnote = footnoteReferenceLabel(text, opener.labelStart, opener.textEnd ?? marker.index, marker.index);
        if (footnote === undefined) markNonText(opener.textEnd);
        else {
          markNonText(opener.start);
          tokens.length = opener.tokenStart;
          notes.length = opener.noteStart;
          if (footnote) notes.push({ footnote });
        }
        continue;
      }
      markNonText(opener.start);
      markers.lastIndex = link.end;
      if (opener.image) {
        tokens.length = opener.tokenStart;
        tokens.push({ target: decodeMarkdownDestination(link.target) });
      } else {
        noLinkOpeners = true;
      }
    } else if (!brackets.length && (marker[0] === "www." || /^(?:https?|ftp):\/\/$/i.test(marker[0]))) {
      const end = afterGfmUrl(text, marker.index, marker[0]);
      if (end !== undefined) markers.lastIndex = end;
    }
  }
  return tokens.concat(notes);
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

const htmlImageAttributes = new RegExp(
  `${htmlSpace}+([^${htmlWhitespace}=/>]+)` +
  `(?:${htmlSpace}*=${htmlSpace}*(?:"([^"]*)"|'([^']*)'|([^${htmlWhitespace}"'<>]+)))?` +
  `|${htmlSpace}+|[^${htmlWhitespace}]+`,
  "gy",
);
const htmlImageUrl = new RegExp(`[^${htmlWhitespace}](?:.*[^${htmlWhitespace}])?`, "s");
const srcsetSeparators = new RegExp(`[${htmlWhitespace},]*`, "y");
const srcsetUrl = new RegExp(`[^${htmlWhitespace}]+`, "y");
const srcsetSpace = new RegExp(htmlSpace);
const srcsetDimension = /^0*[1-9][0-9]*[wh]$/;
const srcsetDensity = /^-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?x$/;

function* srcsetUrls(value) {
  let position = 0;
  while (position < value.length) {
    srcsetSeparators.lastIndex = position;
    srcsetSeparators.test(value);
    const urlStart = srcsetSeparators.lastIndex;
    if (urlStart === value.length) return;
    srcsetUrl.lastIndex = urlStart;
    srcsetUrl.test(value);
    position = srcsetUrl.lastIndex;

    let urlEnd = position;
    while (value[urlEnd - 1] === ",") urlEnd--;
    if (urlEnd < position) {
      yield value.slice(urlStart, urlEnd);
      continue;
    }

    const types = new Set();
    let valid = true;
    while (position < value.length) {
      const char = value[position];
      if (char === ",") {
        position++;
        break;
      }
      if (srcsetSpace.test(char)) {
        position++;
        continue;
      }

      const start = position;
      while (position < value.length && value[position] !== "," && !srcsetSpace.test(value[position])) {
        if (value[position] === "(") {
          const close = value.indexOf(")", position + 1);
          position = close === -1 ? value.length : close + 1;
        } else {
          position++;
        }
      }
      const descriptor = value.slice(start, position);
      const type = descriptor.at(-1);
      if (types.has(type) || !(srcsetDimension.test(descriptor) || srcsetDensity.test(descriptor))) {
        valid = false;
      } else if (type === "x") {
        const density = Number(descriptor.slice(0, -1));
        if (!Number.isFinite(density) || density < 0) valid = false;
      }
      types.add(type);
    }

    if (types.has("x") && types.size > 1) valid = false;
    if (types.has("h") && !types.has("w")) valid = false;
    if (valid) yield value.slice(urlStart, urlEnd);
  }
}

function* htmlImageTargets(token) {
  if (token.closing || (token.name !== "img" && token.name !== "source")) return;
  const wanted = new Set(token.name === "img" ? ["src", "srcset"] : ["srcset"]);
  for (const [, name, doubleQuoted, singleQuoted, bare] of token.attributes.matchAll(htmlImageAttributes)) {
    if (!name) continue;
    const attribute = name.toLowerCase();
    if (!wanted.delete(attribute)) continue;
    const value = decodeHTMLAttribute(doubleQuoted ?? singleQuoted ?? bare ?? "");
    if (attribute === "src") yield value.match(htmlImageUrl)?.[0] ?? "";
    else yield* srcsetUrls(value);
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
  const oversized = new Set(files.filter((f) => size(f) > 1024 * 1024));
  for (const f of oversized) fail(f, "over 1 MB");
  const caps = { "README.md": 300, "AGENTS.md": 450, "JOURNEYS.md": 500, "QUALITY.md": 500 };
  for (const [f, cap] of Object.entries(caps)) {
    if (!files.includes(f)) { fail(f, "missing"); continue; }
    if (f === "README.md" && oversized.has(f)) continue;
    const n = words(read(f));
    if (n > cap) fail(f, `${n} words, cap ${cap}`);
  }
  for (const f of files.filter((f) => /^docs\/decisions\/\d{4}-.+\.md$/.test(f))) {
    const n = words(read(f));
    if (n > 220) fail(f, `${n} words, cap 220`);
  }

  for (const f of files.filter((f) => f === "README.md" || /^docs\/[^/]+\.md$/.test(f))) {
    if (f === "README.md" && oversized.has(f)) continue;
    const head = read(f).split("\n").slice(0, 25).join("\n");
    if (!/```|!\[|<img|<svg/.test(head)) fail(f, "no diagram or image in the first 25 lines");
  }

  if (files.includes("README.md") && !oversized.has("README.md")) {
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
