import {cut} from './labels.ts'
import {blockText, childrenOf, codeOf, contentOf, inlineText, itemContent, itemsOf, leafText, linkId, linkWords, nestedOf, type Block, type Inline, type Item, type Note, type Title} from './model.ts'

const MARKS: Record<string, [string, string]> = {strong: ['**', '**'], em: ['*', '*'], strikethrough: ['~~', '~~'], underline: ['<u>', '</u>']}

// A run of * or ~ opens only where the words it starts do not begin with punctuation or it follows a space or punctuation,
// and closes the same way at the other end, as import reads it (markdown-inline.ts). So bold “「重要」” inside Chinese text,
// italic “(bar)” right after foo or bold “Note:” right before x would come back as words with the stars in them. Where
// the run cannot open or close, the mark goes out as the HTML tag Markdown readers know, as underline already does.
const TAGS: Record<string, string> = {strong: 'strong', em: 'em', strikethrough: 'del'}

// Markdown ends a line at a carriage return as at a newline, and so does import, so a \r or \r\n (as text pasted from
// Windows or old Mac files may hold) goes out as one line break too, not raw: raw, it would end a heading or the title
// there and bring the rest back as a paragraph of its own.
const escape = (s: string) => s.replace(/[\\`*_[\]<>~]/g, '\\$&').replace(/\r\n?|\n/g, '\\\n')

// A leading `|` is escaped too, as import reads a line that starts with one as a table row and ends the paragraph there.
const LINE_START = /^(#{1,6}(?=\s|$)|[-+>=](?=\s|$)|-{2,}|={2,}|>|\|)/

const guardStart = (s: string) => {
  const indent = s.slice(0, s.length - s.trimStart().length)
  const rest = s.slice(indent.length)
  return indent + (LINE_START.test(rest) ? `\\${rest}` : rest.replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2'))
}

const space = (c: string | undefined) => !!c && /\s/.test(c)

// escape writes a line break as a backslash and a newline. A backslash right before a newline is always the last of an
// odd run, the ones before it being escaped backslashes in pairs, so the two together are one break.
const breakAt = (s: string, i: number) => s[i] === '\\' && s[i + 1] === '\n'

// Where the words in escaped text start and end, past spaces and line breaks.
function wordsFrom(s: string) {
  let i = 0
  for (;;) {
    if (breakAt(s, i)) i += 2
    else if (space(s[i])) i++
    else return i
  }
}

function wordsTo(s: string, from = 0) {
  let i = s.length
  for (;;) {
    if (i - 2 >= from && breakAt(s, i - 2)) i -= 2
    else if (i > from && space(s[i - 1])) i--
    else return i
  }
}

// shared: the words sit inside bold or italic whose run of * opened together with the other mark's, as *** (wordsOf).
type Around = {before?: string; after?: string; shared?: boolean}

const isPunct = (c?: string) => !!c && /[\p{P}\p{S}]/u.test(c)
const firstChar = (s: string) => (s ? String.fromCodePoint(s.codePointAt(0)!) : undefined)
const lastChar = (s: string) => Array.from(s.slice(-2)).at(-1)
// Punctuation at the inner edge of a run needs a space or punctuation on its outer side for the run to open or close there.
const flanks = (inside?: string, outside?: string) => !isPunct(inside) || !outside || space(outside) || isPunct(outside)

// A run of * or ~ set right against another of the same character joins it, and Markdown judges the joined run by
// the characters either side of it all: italic foo. then bold bar as *foo.***bar** has its *** between . and b, so the
// italic cannot close, and bold foo then italic (bar) as **foo***(bar)* has it between o and (, so the italic cannot open.
// So the character a run is judged by is the one past any run of its own character that the words before end with
// (escape writes every * and ~ in words as \* and \~, so an unescaped one there is a mark's run) or after start with.
function charBefore(s: string | undefined, c: string) {
  if (!s) return undefined
  let i = s.length
  while (i > 0 && s[i - 1] === c) i--
  if (i === s.length) return lastChar(s)
  let k = i
  while (k > 0 && s[k - 1] === '\\') k--
  return (i - k) % 2 ? c : lastChar(s.slice(0, i))
}

function charAfter(s: string | undefined, c: string) {
  if (!s) return undefined
  let j = 0
  while (s[j] === c) j++
  return firstChar(s.slice(j))
}

// Bold that opens with italic (or italic with bold) opens with one run of ***, and once the inner mark has closed, the
// rest of that run is still open. Markdown pairs a closing run with the nearest open one whose length suits it, so a run
// of * set inside a word, which can close as well as open, closes that rest instead of opening its own mark: bold
// *a* b*c* as ***a* b*c*** comes back as italic in italic with ** left over. There such a mark goes out as its tag.
const closes = (inside?: string, outside?: string) => !!outside && !space(outside) && (!isPunct(outside) || space(inside) || isPunct(inside))

// How many * a mark's run of * stands in once it joins the runs either side of it. escape writes every * in words as \*,
// so an unescaped * at an edge belongs to a mark's run.
const leadingStars = (s = '') => s.length - s.replace(/^\*+/, '').length

function trailingStars(s = '') {
  let i = s.length
  while (i > 0 && s[i - 1] === '*') i--
  let k = i
  while (k > 0 && s[k - 1] === '\\') k--
  return s.length - i - ((i - k) % 2)
}

// Markdown pairs an opening run with a closing one only if their lengths do not add to a multiple of three, unless both
// are, wherever either run could open as well as close (the rule third reads in markdown-inline.ts). A mark's own runs
// never break it, but joined with the run of the mark before or after it they can: bold a. then italic that opens with
// bold (b and goes on with c goes out as **a.*****(b**c*, whose run of five cannot pair with the closing *, so the italic
// comes back as words with stars in them. Where the joined runs would break it, the mark goes out as its tag.
const thirds = (open: number, close: number) => (open + close) % 3 === 0 && (open % 3 !== 0 || close % 3 !== 0)

// A mark goes round the words only, with spaces and line breaks at either end left outside, as a run of * or ~ next
// to a space does not open or close, and a break's backslash would escape the closing run or keep the opening one shut.
// before is what is written before the mark and after what is written after it.
function wrap(inner: string, [open, close]: [string, string], tag?: string, {before, after, shared}: Around = {}) {
  const from = wordsFrom(inner)
  const to = wordsTo(inner, from)
  if (from === to) return inner
  const words = inner.slice(from, to)
  const outside = from ? inner[from - 1] : charBefore(before, open[0])
  const joinedBefore = from ? 0 : trailingStars(before)
  const joinedAfter = to < inner.length ? 0 : leadingStars(after)
  const thirdsBreak = open[0] === '*' && joinedBefore + joinedAfter > 0 && thirds(joinedBefore + open.length + leadingStars(words), trailingStars(words) + close.length + joinedAfter)
  const runs = flanks(firstChar(words), outside) && flanks(lastChar(words), to < inner.length ? inner[to] : charAfter(after, close.at(-1)!)) && !(shared && open[0] === '*' && closes(firstChar(words), outside)) && !thirdsBreak
  const [o, c] = tag && !runs ? [`<${tag}>`, `</${tag}>`] : [open, close]
  return `${inner.slice(0, from)}${o}${words}${c}${inner.slice(to)}`
}

// Import reads a line break in a code span as a space, and a newline here would end the line, so a code span that went
// on with #, - or ``` on its next line would open a heading, list or fence there. The break goes out as that space.
function codeSpan(code: string) {
  const s = code.replace(/\r\n?|\n/g, ' ')
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length))
  const ticks = '`'.repeat(longest + 1)
  const pad = s.startsWith('`') || s.endsWith('`') || (s.startsWith(' ') && s.endsWith(' ') && s.trim()) ? ' ' : ''
  return `${ticks}${pad}${s}${pad}${ticks}`
}

// encodeURIComponent keeps ( and ), and an image line on import takes no bracket at all, so they go out as %28 and %29.
const dest = (href: string) => href.replace(/[\s<>]/g, encodeURIComponent).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))

// Import reads a backslash before punctuation in a link address as an escape (markdown-inline.ts), so each backslash
// in a link's address goes out doubled and comes back as one. A ( or ) with no partner would end the link early or
// leave it open, so each bracket goes out escaped and comes back as the bracket.
const linkDest = (href: string) => href.replace(/[\\()]/g, '\\$&').replace(/[\s<>]/g, encodeURIComponent)

// A title may hold | [ ] or a backslash, which import would read as the alias split, the end of the link or an escape,
// so each is escaped as parseInline reads it back (wikiAt in markdown-inline.ts).
const wikiWords = (s: string) => s.replace(/[\\|[\]]/g, '\\$&')

function wikilink(x: Inline, title: Title) {
  const words = linkWords(x, title)
  const target = title(linkId(x.docId)) ?? x.target ?? words
  return words && words !== target ? `[[${wikiWords(target)}|${wikiWords(words)}]]` : `[[${wikiWords(target)}]]`
}

const STARS = new Set(['strong', 'em'])

// Words inside strikethrough or underline sit between its runs of ~ or its tags, which start and end with punctuation
// (~~, <del>, <u>), so a mark at either end of them is judged against that punctuation, not as if it opened the line:
// bold *a* ~~*(b)*~~ as ***a* ~~*(b)*~~** has a * after ~~ that can close, and it would close the bold instead.
const EDGES: Record<string, [string, string]> = {strikethrough: ['~~', '~~'], underline: ['<u>', '</u>']}

function wordsOf(x: Inline, title: Title, shared = false): string {
  const own = leafText(x)
  if (own) return escape(own)
  const words = inlines(childrenOf(x), title, shared, EDGES[x.type])
  // escape writes every * in words as \*, so words that start with one start with a mark's run, which joins this one.
  return !shared && STARS.has(x.type) && words.startsWith('*', wordsFrom(words)) ? inlines(childrenOf(x), title, true) : words
}

function one(x: Inline, title: Title, shared = false): string {
  if (x.type === 'wikilink') return wikilink(x, title)
  if (x.type === 'code') return codeSpan(codeText(x))
  const words = wordsOf(x, title, shared)
  if (x.type === 'link') {
    const href = (x as {href?: unknown}).href
    return typeof href === 'string' && href ? `[${words || escape(href)}](${linkDest(href)})` : words
  }
  const mark = MARKS[x.type]
  return mark ? wrap(words, mark) : words
}

// A run of * or ` is read whole, so two spans of one mark side by side would meet in one run, which import reads as
// words: *a**b* is one em round a**b, and `a``b` one code span holding the ticks. Side by side they read as one span,
// so they go out as one.
const ownWords = (x: Inline): Inline[] => {
  const own = leafText(x)
  return own ? [{type: 'text', value: own}] : childrenOf(x)
}

const codeText = (x: Inline) => leafText(x) ?? inlineText(childrenOf(x))

function joined(c: Inline[]): Inline[] {
  const out: Inline[] = []
  for (const x of c) {
    const last = out.at(-1)
    if (last?.type !== x.type || !(x.type === 'code' || Object.hasOwn(MARKS, x.type))) out.push(x)
    else out[out.length - 1] = x.type === 'code' ? {type: 'code', value: codeText(last) + codeText(x)} : {type: x.type, children: [...ownWords(last), ...ownWords(x)]}
  }
  return out
}

// Markdown reads a ! right before [words](address) as an image, and some apps read ![[title]] as an embed, so words
// that end in ! just before a link would come back without it (or as a picture). Escape never writes a !, so one that
// ends the words before a link is always bare and goes out escaped.
const beforeLink = (s: string, next: string) => (next.startsWith('[') && s.endsWith('!') ? `${s.slice(0, -1)}\\!${next}` : s + next)

// Whether a run of * or ~ opens and closes depends on the characters either side, so bold, italic and strikethrough are
// written once the words before them are. Written as a run or as a tag, a mark starts with a space or punctuation, so the
// piece after one stands in for it as first written.
type Piece = {x: Inline; words?: string; out?: string}

function inlines(c: Inline[], title: Title, shared = false, [lead, trail]: [string?, string?] = []): string {
  const pieces: Piece[] = joined(c).map((x): Piece => (Object.hasOwn(TAGS, x.type) ? {x, words: wordsOf(x, title, shared)} : {x, out: one(x, title, shared)}))
  const after: (string | undefined)[] = []
  for (let i = pieces.length - 1, next = trail; i >= 0; i--) {
    after[i] = next
    const {x, words, out} = pieces[i]
    next = (out ?? wrap(words!, MARKS[x.type])) || next
  }
  return pieces.reduce((s, {x, words, out}, i) => beforeLink(s, out ?? wrap(words!, MARKS[x.type], TAGS[x.type], {before: (lead ?? '') + s, after: after[i], shared})), '')
}

// A line break at the end of a block has nothing after it to break before, and Markdown reads a backslash that ends
// a paragraph as a backslash, so trailing breaks and spaces are left off.
function prose(c: Inline[], title: Title) {
  const s = inlines(c, title)
  return guardStart(s.slice(0, wordsTo(s))).replace(/(?<=\\\n)[^\n]*/g, guardStart)
}

// A backtick fence's line holds no other backtick (CommonMark 4.5), so a language holding one goes out on a ~~~ fence,
// whose line may: after ```, the line would read as words and the closing ``` would open a code block taking in the rest
// of the note. A space parts the tildes from the language, so one that starts with ~ is not read as part of the fence.
function fence(b: Block) {
  const body = codeOf(b)
  const lang = typeof b.lang === 'string' ? b.lang : ''
  const [mark, runs] = lang.includes('`') ? ['~', /~{3,}/g] : ['`', /`{3,}/g]
  const ticks = mark.repeat(Math.max(3, ...(body.match(runs) ?? []).map((r) => r.length + 1)))
  return [`${ticks}${mark === '~' ? ' ' : ''}${lang}`, ...body.split('\n'), ticks]
}

const checked = (it: Item) => typeof it === 'object' && !Array.isArray(it) && it.checked === true

// Markdown list numbers run from 0 to nine digits. Import takes the start from the first marker only, so a list near
// the top repeats the last number rather than growing a tenth digit, which would read as words in the item before it.
const MAX_NUMBER = 999_999_999

function list(b: Block, title: Title, other: boolean): string[] {
  const start = Number.isInteger(b.start) ? Math.min(Math.max(b.start!, 0), MAX_NUMBER) : 1
  const bullet = other ? '*' : '-'
  return itemsOf(b).flatMap((it, i) => {
    const marker = b.ordered ? `${Math.min(start + i, MAX_NUMBER)}${other ? ')' : '.'} ` : b.task ? `${bullet} [${checked(it) ? 'x' : ' '}] ` : `${bullet} `
    const pad = ' '.repeat(b.ordered ? marker.length : 2)
    const content = prose(itemContent(it), title)
    const [first, ...rest] = content.split('\n')
    const children = bodyMarkdown(nestedOf(it), title)
    const separator = content.trim() || b.task ? [''] : []
    const continuation = children ? [...rest, ...separator, ...children.split('\n')] : rest
    return [marker + first, ...continuation.map((l) => (l ? pad + l : l))]
  })
}

// Import reads an image from its own line only, so a line break in alt text (pasted from another app, or as a \r or \r\n
// from Windows or old Mac files) would split it there and bring the image back as a link. A break, with the spaces
// and any blank lines round it, goes out as one space, as in a heading or a code span.
const altText = (alt: unknown) => escape(typeof alt === 'string' ? alt.replace(/\s*[\r\n]\s*/g, ' ') : '')

const asLines = (s: string) => (s.trim() ? s.split('\n') : [])

// Import trims a heading line before it looks for a closing # run, so a heading that ends in # and then spaces
// or a line break needs that # escaped as well.
const headingWords = (s: string) => s.replace(/\\?\n/g, ' ').replace(/([^\\])#([ \t]*)$/, '$1\\#$2')

function lines(b: Block, title: Title, other = false): string[] {
  if (b.type === 'heading') {
    const words = headingWords(prose(contentOf(b), title))
    return words.trim() ? [`${'#'.repeat(Math.min(6, Math.max(1, Number(b.level) || 1)))} ${words}`] : []
  }
  if (b.type === 'list') return list(b, title, other)
  if (b.type === 'code') return fence(b)
  if (b.type === 'blockquote' || b.type === 'pullquote') return asLines(prose(contentOf(b), title)).map((l) => `> ${l}`)
  if (b.type === 'divider') return ['---']
  if (b.type === 'image') {
    const {src, alt} = b as {src?: unknown; alt?: unknown}
    return typeof src === 'string' && src ? [`![${altText(alt)}](${dest(src)})`] : []
  }
  if (b.type === 'paragraph') return asLines(prose(contentOf(b), title))
  return asLines(guardStart(escape(blockText(b))))
}

const listKind = (b: Block) => (b.type !== 'list' ? null : b.ordered ? 'numbered' : b.task ? 'checklist' : 'bullet')

// Import, as Markdown does, runs two lists of one kind into one, blank line or not, unless the second changes its bullet
// or the mark after its numbers. So a list right after one of its kind goes out with the other mark: - then *, 1. then 1).
export function bodyMarkdown(blocks: Block[], title: Title): string {
  const out: string[] = []
  let last: {kind: string | null; other: boolean} = {kind: null, other: false}
  for (const b of blocks) {
    const kind = listKind(b)
    const other = !!kind && kind === last.kind && !last.other
    const l = lines(b, title, other)
    if (!l.length) continue
    out.push(l.join('\n'))
    last = {kind, other}
  }
  return out.join('\n\n')
}

function frontMatter(tags: string[], notebook?: string) {
  const rows = [...(tags.length ? [`tags: ${JSON.stringify(tags)}`] : []), ...(notebook ? [`notebook: ${JSON.stringify(notebook)}`] : [])]
  return rows.length ? ['---', ...rows, '---'].join('\n') : ''
}

// Import reads a --- on the first line as the start of front matter, so a divider that opens a file with no front matter
// and no title goes out as ***, which import only ever reads as a divider.
const openingRule = (body: string) => body.replace(/^---(?=\n|$)/, '***')

// Import reads a level-1 heading on the first line as the title, so a note with no title that opens with one would come
// back titled by it, with the heading gone from its body. Underlined with ===, it reads as that heading and never as a title.
const openingHeading = (body: string) => body.replace(/^# [ \t]*([^\n]*)/, '$1\n===')

export function toMarkdown(n: Note, {title, notebook}: {title: Title; notebook?: string}): string {
  const front = frontMatter(n.tags, notebook)
  const heading = n.title.trim() ? `# ${headingWords(guardStart(escape(n.title.trim())))}` : ''
  const body = bodyMarkdown(n.blocks, title)
  const parts = [front, heading, heading ? body : openingHeading(front ? body : openingRule(body))].filter(Boolean)
  return parts.length ? `${parts.join('\n\n')}\n` : ''
}

const utf8 = new TextEncoder()

// Windows keeps these names for devices, with any extension after them, so a file named NUL.md or Aux.notes.md
// in a notebook export cannot be unpacked there. A leading _ keeps the title readable and the name a plain file.
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)\s*(?:\.|$)/i

function safe(t: string, bytes: Uint8Array) {
  const tidy = t
    .replace(/\s*[/\\:*?"<>|\x00-\x1f\x7f]+\s*/g, ' - ')
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
    .replace(/^[\s.-]+|[\s-]+$/g, '')
  // A cut never ends inside a character as it is drawn (cut in labels.ts): half a flag, an emoji without its skin tone or
  // ZWJ partner, or a letter without its accent would name the file with another character. Only one character too long
  // to fit whole is cut inside.
  const fit = (s: string) => {
    const stem = Array.from(s).slice(0, 100).join('')
    const {read} = utf8.encodeInto(stem, bytes)
    return (cut(s, read) || s.slice(0, read)).trim()
  }
  const stem = fit(tidy)
  return (DEVICE.test(stem) ? fit(`_${tidy}`) : stem) || 'Untitled'
}

const nameKey = (name: string) => name.toLowerCase().normalize('NFC')

export function fileNames(titles: string[]): string[] {
  const extension = '.md'
  const bytes = new Uint8Array(255 - extension.length - ` ${titles.length}`.length)
  const used = new Set<string>()
  return titles.map((t) => {
    const stem = safe(t, bytes)
    let name = stem
    for (let k = 2; used.has(nameKey(name)); k++) name = `${stem} ${k}`
    used.add(nameKey(name))
    return name + extension
  })
}
