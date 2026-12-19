import {childrenOf, inlineText, type Block, type Inline, type Item} from './model.ts'
import {parseInline, unsafeHref, type Resolve} from './markdown-inline.ts'

export type Read = {fallback: string; id: () => string; resolve: Resolve}
export type Parsed = {title: string; tags: string[]; blocks: Block[]}

export const MAX_FILE_BYTES = 256 * 1024
export const MARKDOWN = /\.(md|markdown|txt)$/i

export function sortFiles<F extends {name: string; size: number}>(files: F[]) {
  const take: F[] = []
  const skip: {name: string; why: string}[] = []
  for (const f of files) {
    if (!MARKDOWN.test(f.name)) skip.push({name: f.name, why: 'not Markdown'})
    else if (f.size > MAX_FILE_BYTES) skip.push({name: f.name, why: `over ${MAX_FILE_BYTES / 1024} KB`})
    else take.push(f)
  }
  return {take, skip}
}

// A backtick fence's line holds no other backtick (CommonMark 4.5): ```a``b``` then words is a paragraph that opens with
// code, as export writes code holding `` there, and reading it as a fence would turn the rest of the note into code.
// A ~~~ fence's language may hold backticks, as export writes a language that holds one, so it is read whole.
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})[ \t]*(\S*)/
const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)/
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^ {0,3}> ?/
const IMAGE = /^ {0,3}!\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)[ \t]*$/
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/
// Lines are split on \n only, so an item's text may still hold a line separator (U+2028, U+2029), as some Mac apps
// write a line break. The s flag lets the item's text run on through it, or the line would not read as an item at all.
const ITEM = /^( *)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/s
const TASK = /^\[([ xX])\](?:[ \t]+|$)(.*)$/s

export function decodeText(bytes: Uint8Array): string | null {
  try {
    const t = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
    return t.includes('\u0000') ? null : t
  } catch {
    return null
  }
}

function headingOf(line: string) {
  const m = HEADING.exec(line)
  if (!m) return null
  const rest = line.slice(m[0].length).trim()
  let end = rest.length
  while (end > 0 && rest[end - 1] === '#') end--
  const closed = end < rest.length && (end === 0 || rest[end - 1] === ' ' || rest[end - 1] === '\t')
  return {level: m[1].length, words: closed ? rest.slice(0, end).trim() : rest}
}

const indentOf = (l: string) => l.length - l.trimStart().length

// Each tab that leads a line reads as four spaces for the shape of the blocks, but a code block keeps its tabs: a
// Makefile recipe or Go code exports with them. So each line is kept as written too, and a fenced line drops only the
// columns its containers take, a tab cut through by them leaving the spaces it has past them.
const expand = (l: string) => l.replace(/^[ \t]+/, (w) => w.replace(/\t/g, '    '))

function dropColumns(raw: string, n: number) {
  let col = 0
  let i = 0
  while (col < n && (raw[i] === ' ' || raw[i] === '\t')) {
    const w = raw[i++] === '\t' ? 4 : 1
    if (col + w > n) return ' '.repeat(col + w - n) + raw.slice(i)
    col += w
  }
  return raw.slice(i)
}

const blank = (l: string) => !l.trim()

type Mark = {indent: number; col: number; ordered: boolean; bullet: string; start: number; task: boolean; checked: boolean; rest: string}

function itemOf(line: string): Mark | null {
  const m = ITEM.exec(line)
  if (!m || RULE.test(line)) return null
  const [, lead, marker, gap, body] = m
  const ordered = /\d/.test(marker)
  const task = !ordered ? TASK.exec(body) : null
  const col = lead.length + marker.length + (gap.length > 4 || !body ? 1 : gap.length)
  return {indent: lead.length, col, ordered, bullet: marker.slice(-1), start: ordered ? parseInt(marker, 10) : 1, task: !!task, checked: !!task && task[1] !== ' ', rest: task ? task[2] : body}
}

const opensBlock = (l: string) => FENCE.test(l) || !!headingOf(l) || RULE.test(l) || QUOTE.test(l)

// A line that ends in an odd run of backslashes ends in a hard break: the pairs before the last one are
// escaped backslashes, so text ending in \ and then a break exports as \\\ and reads back as both.
const breaksWithBackslash = (t: string) => (t.length - t.replace(/\\+$/, '').length) % 2 === 1

function joinLines(lines: string[]) {
  return lines
    .map((l, i) => {
      const t = l.trim()
      if (i === lines.length - 1) return t
      if (breaksWithBackslash(t)) return `${t.slice(0, -1)}\n`
      return /\S {2,}$/.test(l) ? `${t}\n` : `${t} `
    })
    .join('')
}

type Ctx = Read

const prose = (type: string, lines: string[], ctx: Ctx, extra: Partial<Block> = {}): Block => ({id: ctx.id(), type, ...extra, content: parseInline(joinLines(lines), ctx.resolve)})

function closes(line: string, mark: string) {
  const close = FENCE.exec(line)
  return !!close && close[1][0] === mark[0] && close[1].length >= mark.length && !line.trim().slice(close[1].length).trim()
}

function fenced(lines: string[], raw: string[], i: number, ctx: Ctx) {
  const [, mark, lang] = FENCE.exec(lines[i])!
  const pad = indentOf(lines[i])
  const body: string[] = []
  let j = i + 1
  for (; j < lines.length; j++) {
    if (closes(lines[j], mark)) break
    body.push(dropColumns(raw[j], Math.min(pad, indentOf(lines[j]))))
  }
  return {block: {id: ctx.id(), type: 'code', ...(lang && {lang}), value: body.join('\n')} as Block, next: j + 1}
}

const imageLine = (l: string) => {
  const m = IMAGE.exec(l)
  return !!m && !unsafeHref(m[2])
}

// An unmarked line carries on an open paragraph, as in CommonMark, unless it starts a block of its own.
const lazy = (l: string, run: Run) => run.open && !blank(l) && !opensBlock(l) && !itemOf(l) && !imageLine(l) && !l.trimStart().startsWith('|')

// Whether the lines seen so far in a quote or list item end in an open paragraph. A heading, rule, setext underline,
// fence (and everything inside it), indented code, empty item or blank line leaves none, so a lazy line after it starts
// a block outside. `items` holds the list items still open, outermost first, each as the quote markers before its
// marker and where its content starts after them. `depth` counts the quote markers around an open fence. An open fence
// sits in every open item, as a fence line drops the items it does not carry, so inside it only the items' content
// columns and those quote markers are stripped and a `>` in the code body never reads as a closing fence. A line that
// does not carry every item ends the innermost, and the fence with it, as when a sibling item starts.
type Open = {outer: number; col: number}
type Run = {open: boolean; fence: string; depth: number; items: Open[]}
const fresh = (): Run => ({open: false, fence: '', depth: 0, items: []})

// Sticky twins of QUOTE and ITEM's marker, matched at an index so stripping a long run of markers stays linear.
const QUOTE_AT = / {0,3}> ?/y
const MARKER_AT = /( {0,3}(?:[-*+]|\d{1,9}[.)]))([ \t]+|$)/y

function at(re: RegExp, line: string, from: number) {
  re.lastIndex = from
  return re.exec(line)
}

// Strips `n` quote markers from `i` on and returns where the rest starts, or -1 when the line has fewer (its quote has ended).
function unquoted(line: string, n: number, i = 0) {
  for (let k = 0; k < n; k++) {
    const q = at(QUOTE_AT, line, i)
    if (!q) return -1
    i += q[0].length
  }
  return i
}

// The rest of a line inside an open fence once its containers are stripped, or null when one of them has ended. The
// open items are walked as `kept` walks them, so a quote marker behind an item's content column, as in
// `>     >     code` under `> 10. > 10. ~~~`, is found where it sits.
function inFence(run: Run, line: string) {
  const own = run.items[run.items.length - 1]
  if (!own) {
    const i = unquoted(line, run.depth)
    return i < 0 ? null : line.slice(i)
  }
  const {n, at: from} = kept(run.items, line)
  if (n < run.items.length) return null
  const i = unquoted(line, run.depth - own.outer, from)
  return i < 0 ? null : line.slice(i)
}

// How many of the open list items, outermost first, a line carries on: it has their quote markers and is blank or
// indented to their content after them. Also returns where the innermost of those items' content starts on the line.
// Quote markers nest outward in, so `outer` never falls along `items` and, for one `outer`, `col` only grows. Every
// item under deeper quote markers sits inside the items under fewer, so the next quote marker is looked for only past
// the content column of the innermost item before it, as in `> 10. > 10. words` / `>     >     ~~~`, and only when the
// line carries all of those items. Each depth's items are binary-searched and the line is walked once, so a line costs
// its own length plus a logarithm per quote marker it carries, however many items are open.
function kept(items: Open[], line: string) {
  const last = line.trimEnd().length
  // The first index in [lo, hi) whose item fails `ok`, for an `ok` that holds up to some index and fails after it.
  const cut = (lo: number, hi: number, ok: (o: Open) => boolean) => {
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (ok(items[mid])) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  let best = {n: 0, at: 0}
  for (let d = 0, i = 0, lo = 0; lo < items.length; d++) {
    const hi = cut(lo, items.length, (o) => o.outer <= d)
    if (hi > lo) {
      let k = i
      while (line[k] === ' ' || line[k] === '\t') k++
      const n = k >= last ? hi : cut(lo, hi, (o) => o.col <= k - i)
      if (n > lo) best = {n, at: Math.min(i + items[n - 1].col, line.length)}
      if (n < hi || k >= last) break
      i += items[hi - 1].col
    }
    const q = at(QUOTE_AT, line, i)
    if (!q) break
    i += q[0].length
    lo = hi
  }
  return best
}

// A list marker breaks into an open paragraph only when it is a bullet or `1.`/`1)` with words after it.
const interrupts = (marker: string, rest: string) => !blank(rest) && (!/\d/.test(marker) || parseInt(marker.trim(), 10) === 1)

function see(run: Run, line: string) {
  if (run.fence) {
    const l = inFence(run, line)
    if (l !== null) {
      if (closes(l, run.fence)) run.fence = ''
      return
    }
    run.fence = ''
  }
  // Quote and list markers nest in any order (`> - > ## x`), so strip them in turn until neither leads. A marker
  // followed by five or more spaces keeps all but one, as its content then starts with indented code.
  // A new item starts with no open paragraph, so indented code right after its marker is code; a marker that cannot
  // break into the open paragraph is just more of its words. A line that does not carry on the innermost open item
  // leaves the paragraph only lazily, so any marker on it starts an item, as `2.` does after `1. words`.
  // Stripping starts where the content of the innermost item the line carries on starts, so a fence, heading, rule,
  // quote or marker there opens a block even when that item's content sits four or more columns in, as after `10. `.
  const {n: keep, at: from} = kept(run.items, line)
  const free = keep < run.items.length
  const was = run.open
  let i = keep ? from : 0
  let depth = keep ? run.items[keep - 1].outer : 0
  let base = keep ? from - run.items[keep - 1].col : 0
  let col = -1
  for (;;) {
    const q = at(QUOTE_AT, line, i)
    if (q) {
      i += q[0].length
      depth++
      base = i
      continue
    }
    const m = at(MARKER_AT, line, i)
    if (!m || (!free && run.open && !interrupts(m[1], line.slice(i + m[0].length)))) break
    run.open = false
    i += m[1].length + (m[2].length > 4 ? 1 : m[2].length)
    if (col < 0) run.items.length = keep
    col = i - base
    run.items.push({outer: depth, col})
  }
  const inner = line.slice(i)
  const fence = FENCE.exec(inner)
  const code = !run.open && indentOf(inner) >= 4
  run.open = !fence && !code && !blank(inner) && !headingOf(inner) && !RULE.test(inner) && !(run.open && SETEXT.test(inner))
  // An unmarked line that only carries the paragraph on lazily keeps the items it sits in open.
  const top = run.items[run.items.length - 1]
  if (col < 0 && free && !(was && run.open && depth <= top.outer)) run.items.length = keep
  if (fence) Object.assign(run, {fence: fence[1], depth})
}

function quoted(lines: string[], i: number, ctx: Ctx) {
  const inside: string[] = []
  const run = fresh()
  let j = i
  for (; j < lines.length; j++) {
    const l = lines[j]
    if (QUOTE.test(l)) inside.push(l.replace(QUOTE, ''))
    else if (lazy(l, run)) inside.push(l)
    else break
    see(run, inside[inside.length - 1])
  }
  const paras = inside.join('\n').split(/\n[ \t]*\n/).map((p) => p.split('\n')).filter((p) => p.some((l) => !blank(l)))
  return {blocks: paras.map((p) => prose('pullquote', p, ctx)), next: j}
}

function belongs(l: string, m: Mark) {
  return indentOf(l) >= m.col || (indentOf(l) > m.indent && !!itemOf(l))
}

function item(lines: string[], raw: string[], i: number, m: Mark, ctx: Ctx) {
  const body = [m.rest]
  const asWritten = [m.rest]
  const run = fresh()
  see(run, lines[i].slice(m.col))
  let j = i + 1
  while (j < lines.length) {
    const l = lines[j]
    if (blank(l)) {
      let k = j
      while (k < lines.length && blank(lines[k])) k++
      if (k < lines.length && indentOf(lines[k]) >= m.col) {
        body.push(...lines.slice(j, k).map(() => ''))
        asWritten.push(...lines.slice(j, k).map(() => ''))
        see(run, '')
        j = k
        continue
      }
      break
    }
    if (belongs(l, m)) {
      const cut = Math.min(indentOf(l), m.col)
      body.push(l.slice(cut))
      asWritten.push(dropColumns(raw[j], cut))
    } else if (run.open && !itemOf(l) && !opensBlock(l)) {
      body.push(l.trim())
      asWritten.push(raw[j].trim())
    } else break
    see(run, body[body.length - 1])
    j++
  }
  let head = 0
  while (head < body.length && !blank(body[head]) && (head === 0 || (!itemOf(body[head]) && !opensBlock(body[head])))) head++
  const children = blocks(body.slice(head), ctx, asWritten.slice(head))
  const it: Item = {content: parseInline(joinLines(body.slice(0, head)), ctx.resolve), ...(m.task && {checked: m.checked}), ...(children.length && {children})}
  return {it, next: j}
}

// A new bullet, or a new mark after the numbers (1. then 1)), starts a new list (CommonMark 5.3), so two lists in a row stay two.
const sameList = (m: Mark | null, first: Mark): m is Mark => !!m && m.ordered === first.ordered && m.bullet === first.bullet && m.task === first.task && m.indent < first.col

function list(lines: string[], raw: string[], i: number, first: Mark, ctx: Ctx) {
  const items: Item[] = []
  let j = i
  while (j < lines.length) {
    const m = itemOf(lines[j])
    if (!sameList(m, first)) break
    const {it, next} = item(lines, raw, j, m, ctx)
    items.push(it)
    j = next
    let k = j
    while (k < lines.length && blank(lines[k])) k++
    const after = k < lines.length ? itemOf(lines[k]) : null
    if (sameList(after, first)) j = k
  }
  const block: Block = {id: ctx.id(), type: 'list', ordered: first.ordered, ...(first.task && {task: true}), ...(first.ordered && first.start !== 1 && {start: first.start}), items}
  return {block, next: j}
}

function paragraph(lines: string[], i: number, ctx: Ctx) {
  if (lines[i].trimStart().startsWith('|')) return {blocks: [prose('paragraph', [lines[i]], ctx)], next: i + 1}
  const run = [lines[i]]
  let j = i + 1
  for (; j < lines.length; j++) {
    const l = lines[j]
    const setext = SETEXT.exec(l)
    if (setext) return {blocks: [prose('heading', run, ctx, {level: setext[1][0] === '=' ? 1 : 2})], next: j + 1}
    const m = itemOf(l)
    if (blank(l) || opensBlock(l) || l.trimStart().startsWith('|') || (m && (!m.ordered || m.start === 1) && m.rest.trim())) break
    run.push(l)
  }
  return {blocks: [prose('paragraph', run, ctx)], next: j}
}

function blocks(lines: string[], ctx: Ctx, raw: string[]): Block[] {
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    if (blank(l)) {
      i++
      continue
    }
    const heading = headingOf(l)
    const image = IMAGE.exec(l)
    const m = itemOf(l)
    let step: {blocks: Block[]; next: number}
    if (FENCE.test(l)) step = one(fenced(lines, raw, i, ctx))
    else if (heading) step = {blocks: [prose('heading', [heading.words], ctx, {level: Math.min(3, heading.level)})], next: i + 1}
    else if (RULE.test(l)) step = {blocks: [{id: ctx.id(), type: 'divider'}], next: i + 1}
    else if (QUOTE.test(l)) step = quoted(lines, i, ctx)
    else if (m) step = one(list(lines, raw, i, m, ctx))
    else if (image && !unsafeHref(image[2])) step = {blocks: [{id: ctx.id(), type: 'image', src: image[2], ...(image[1] && {alt: image[1].replace(/\\([!-/:-@[-`{-~])/g, '$1')})} as Block], next: i + 1}
    else step = paragraph(lines, i, ctx)
    out.push(...step.blocks)
    i = step.next
  }
  return out
}

const one = ({block, next}: {block: Block; next: number}) => ({blocks: [block], next})

const unquote = (v: string) => {
  const t = v.trim()
  if (/^".*"$/.test(t)) {
    try {
      return String(JSON.parse(t))
    } catch {
      return t.slice(1, -1)
    }
  }
  return /^'.*'$/.test(t) ? t.slice(1, -1).replace(/''/g, "'") : t
}

// YAML reads a bare ~ or null as no value (tags: null is what a script writes for a note with no tags); quoted, it is the word.
const YAML_NULL = /^(?:~|null|Null|NULL)$/

// A [ ] list, like a block list, may hold an item with no value: JSON.stringify writes a hole or an undefined tag as null.
function jsonList(v: string): string[] | null {
  try {
    const list: unknown = JSON.parse(v)
    return Array.isArray(list) ? list.filter((t) => t !== null).map(String) : null
  } catch {
    return null
  }
}

// One quoted YAML string, "…" or '…' with '' for a quote, read whole: tags: "work, home" is the words work, home.
function quotedString(v: string): string | null {
  const t = v.trim()
  if (/^'(?:[^']|'')*'$/.test(t)) return t.slice(1, -1).replace(/''/g, "'")
  try {
    const s: unknown = JSON.parse(t)
    return typeof s === 'string' ? s : null
  } catch {
    return null
  }
}

// Inside [ ], a bare ~ or null item is no tag, so tags: [rope, null] is rope alone. Unbracketed, tags: null, rope is one
// string, so null there is still a word.
// YAML ends a value at a # after a space, so a comment after a closed [ ] list or quoted string is no part of the tags:
// tags: [rope, tide] # from Obsidian is rope and tide. A value that is one list or string whole, as ["a] #b"], has no
// comment, and unclosed, as in tags: rope, #tide, a # still marks a tag.
const COMMENTED = /^(\[.*?\]|"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]+#.*$/

const tagWords = (tags: string) => {
  const v = /^\[.*\]$/.test(tags) || quotedString(tags) !== null ? tags : tags.replace(COMMENTED, '$1')
  const flow = /^\[.*\]$/.test(v)
  // A JSON list, as export writes, hands back each tag already read, so a tag held in quotes keeps them: unquoted again, "draft" would come back draft.
  const words = jsonList(v)?.map((t) => t.trim()) ?? (quotedString(v) ?? v.replace(/^\[|\]$/g, '')).split(',').filter((t) => !(flow && YAML_NULL.test(t.trim()))).map(unquote)
  return words.map((t) => t.replace(/^#/, '')).filter(Boolean)
}

// A plain value (one that opens with no quote or bracket) ends at a # that opens it or follows a space and has a space
// or the line end after it, as YAML reads a comment: - rope # main is the tag rope, and tags: # see below leaves the
// list under it. A # with a word right after it, as in rope, #tide, still marks a tag, and one inside a word, as C#, is the word.
const PLAIN_COMMENT = /(?:^|[ \t]+)#(?:[ \t].*)?$/

const uncommented = (v: string) => (/^["'[]/.test(v) ? v : v.replace(PLAIN_COMMENT, '').trim())

// YAML reads a [ ] list that runs on over the indented rows under it as one list, as Prettier wraps a long one
// (tags:, then [ on the row under it) and a hand edit may break one after a comma, so those rows join it.
function flowRows(rows: string[], at: number, inline: string): string {
  let i = at + 1
  let v = !inline && /^[ \t]+\[/.test(rows[i] ?? '') ? rows[i++].trim() : inline
  while (v.startsWith('[') && !/\][ \t]*(?:#.*)?$/.test(v) && /^[ \t]+\S/.test(rows[i] ?? '')) v += ` ${rows[i++].trim()}`
  return v
}

function frontTags(front: string): string[] {
  const rows = front.split('\n')
  const at = rows.findIndex((r) => /^tags\s*:/i.test(r))
  if (at === -1) return []
  const inline = flowRows(rows, at, uncommented(rows[at].replace(/^tags\s*:/i, '').trim()))
  if (YAML_NULL.test(inline)) return []
  if (inline) return tagWords(inline)
  const out: string[] = []
  // YAML lets a blank row or a comment row sit between the items, so a gap in a hand-edited list keeps the tags after it.
  // A bare - is an item with no value, as is - ~ or - null, so it holds no tag and the list goes on past it.
  for (const r of rows.slice(at + 1)) {
    if (blank(r) || /^\s*#/.test(r)) continue
    const m = /^\s*-(?:\s+(.*))?$/.exec(r)
    if (!m) break
    const item = uncommented((m[1] ?? '').trim())
    if (item && !YAML_NULL.test(item)) out.push(...tagWords(item))
  }
  return out
}

const FRONT = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/
// Front matter is YAML: each row a key, a list item, a comment or an indented line under one. Words between two ---
// lines are a divider, a paragraph and a divider, as a note with no title, tags or notebook that opens with a divider exports.
const YAML_ROW = /^(?:[ \t]|#|-(?:[ \t]|$)|[^\s:#-][^:]*:(?:[ \t]|$))/

function frontOf(text: string) {
  const m = FRONT.exec(text)
  return m && (m[1] ?? '').split('\n').every((r) => blank(r) || YAML_ROW.test(r)) ? m : null
}

export function fromMarkdown(source: string, ctx: Read): Parsed {
  let text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const front = frontOf(text)
  const tags = front ? [...new Set(frontTags(front[1] ?? ''))] : []
  if (front) text = text.slice(front[0].length)
  const written = text.split('\n')
  const lines = written.map(expand)
  let i = 0
  while (i < lines.length && blank(lines[i])) i++
  // The first line is the title when it is a level-1 heading by the same rule the body uses, so up to three spaces may lead it.
  // A title is plain words, so the heading is read as Markdown and keeps only its words: # My *own* [[Boat plan]] is
  // My own Boat plan, not the marks around them, and an escaped mark such as \* is the mark itself.
  const first = headingOf(lines[i] ?? '')
  const titled = first?.level === 1
  const title = (titled && inlineText(parseInline(first.words, () => undefined)).trim()) || ctx.fallback
  return {title, tags, blocks: blocks(lines.slice(titled ? i + 1 : i), ctx, written.slice(titled ? i + 1 : i))}
}

function linkInlines(c: Inline[], resolve: Resolve): Inline[] {
  return c.map((x) => {
    if (x.type === 'wikilink' && x.target && !x.docId) {
      const docId = resolve(x.target)
      return docId ? {...x, docId} : x
    }
    return Array.isArray(x.children) ? {...x, children: linkInlines(childrenOf(x), resolve)} : x
  })
}

const linkItem = (it: Item, resolve: Resolve): Item =>
  typeof it === 'object' && !Array.isArray(it) ? {...it, ...(it.content && {content: linkInlines(it.content, resolve)}), ...(it.children && {children: resolveLinks(it.children, resolve)})} : it

export const resolveLinks = (blocks: Block[], resolve: Resolve): Block[] =>
  blocks.map((b) => ({...b, ...(Array.isArray(b.content) && {content: linkInlines(b.content, resolve)}), ...(Array.isArray(b.items) && {items: b.items.map((it) => linkItem(it, resolve))})}))
