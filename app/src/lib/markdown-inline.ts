import type {Inline} from './model.ts'

export type Resolve = (title: string) => string | undefined

const PUNCT = /[!-/:-@[-`{-~]/
const PLAIN = /[^\\`[!<*_~]+/y
const AUTOLINK = /<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/iy
const TITLE_END = /(?:\s+(?:"[^"\n]{0,512}"|'[^'\n]{0,512}'))?\s*\)/y
const MAX_DEST = 2048
const MAX_DEPTH = 16
const MAX_PARENS = 8
// Chinese and Japanese set no space round an address, and no address holds a full-width mark, so one ends it.
const BARE = /https?:\/\/[^\s<>\u3001-\u3003\u3008-\u301f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]+/g
const OPAQUE = new Set(['link', 'wikilink', 'code'])
const WIKI_ESCAPED = /^[\\|[\]]$/
// Export writes underline as <u>, and bold, italic and strikethrough as tags where a run of * or ~ could not open or close.
const HTML_MARKS: Record<string, string> = {u: 'underline', strong: 'strong', em: 'em', del: 'strikethrough'}
const HTML_OPEN = /<(u|strong|em|del)>/y

// A browser drops tabs and line breaks anywhere in an address and control characters before it, so java<tab>script: opens as script.
export const unsafeHref = (href: string) => /^[\s\u0000-\u001f]*(javascript|vbscript|data):/i.test(href.replace(/[\t\n\r]/g, ''))

// In a link address, as in text, a backslash before ASCII punctuation keeps that character and is not part of the
// address, so [guide](https://example.com/my\_guide) goes to my_guide and an escaped ) does not end the link.
const escapedAt = (s: string, i: number) => s[i] === '\\' && PUNCT.test(s[i + 1] ?? '')
const unescaped = (href: string) => href.replace(/\\([!-/:-@[-`{-~])/g, '$1')

const text = (value: string): Inline => ({type: 'text', value})
const isSpace = (c?: string) => !c || /\s/.test(c)
const isPunct = (c?: string) => !!c && /[\p{P}\p{S}]/u.test(c)

// A delimiter run is judged by the whole characters on either side, so an emoji outside the Basic Multilingual Plane
// (🚀, 🎉) counts as the symbol it is, as ✅ does, and not as half a surrogate pair that is neither space nor punctuation.
const charAt = (s: string, i: number) => (i < s.length ? String.fromCodePoint(s.codePointAt(i)!) : undefined)
const charBefore = (s: string, i: number) => (i > 1 && /[\uDC00-\uDFFF]/.test(s[i - 1]) && /[\uD800-\uDBFF]/.test(s[i - 2]) ? s.slice(i - 2, i) : s[i - 1])

type Cell = {node: Inline | null; raw: string; prev: Cell | null; next: Cell | null; delim?: Delim}
type Delim = {ch: string; n: number; run: number; at: number; open: boolean; close: boolean; cell: Cell; below: Delim | null; above: Delim | null}

const runAt = (s: string, i: number, c: string) => {
  let j = i
  while (s[j] === c) j++
  return j - i
}

function flatten(from: Cell | null, until: Cell | null): Inline[] {
  const out: Inline[] = []
  for (let c = from; c && c !== until; c = c.next) {
    const last = out[out.length - 1]
    const words = c.node ? (c.node.type === 'text' ? (c.node.value ?? '') : null) : c.raw
    if (words === null) out.push(c.node!)
    else if (!words) continue
    else if (last?.type === 'text') last.value += words
    else out.push(text(words))
  }
  return out
}

function unstack(d: Delim) {
  if (d.below) d.below.above = d.above
  if (d.above) d.above.below = d.below
}

function unlink(c: Cell) {
  c.prev!.next = c.next
  if (c.next) c.next.prev = c.prev
}

// CommonMark's rule of three: when either run can both open and close, the two runs pair only if their
// lengths do not add to a multiple of three, unless both lengths are, so **2*3=6** stays bold.
const third = (o: Delim, c: Delim) => o.ch !== '~' && (o.close || c.open) && (o.run + c.run) % 3 === 0 && (o.run % 3 !== 0 || c.run % 3 !== 0)

function canMatch(o: Delim, c: Delim) {
  return o.ch === c.ch && o.open && (o.ch !== '~' || (o.n >= 2 && c.n >= 2)) && !third(o, c)
}

function emphasis(first: Delim | null) {
  // Each closer kind's search floor is a stack position, not a delimiter: a delimiter can be paired away
  // after it becomes a floor, and a later search must still stop there instead of walking the whole stack.
  const bottom = new Map<string, number>()
  let closer = first
  while (closer) {
    if (!closer.close) {
      closer = closer.above
      continue
    }
    const key = `${closer.ch}${closer.open ? 1 : 0}${closer.run % 3}`
    const stop = bottom.get(key) ?? -1
    let o = closer.below
    while (o && o.at > stop && !canMatch(o, closer)) o = o.below
    if (!o || o.at <= stop) {
      bottom.set(key, closer.below?.at ?? -1)
      const next: Delim | null = closer.above
      if (!closer.open) unstack(closer)
      closer = next
      continue
    }
    const use = closer.ch === '~' || (o.n >= 2 && closer.n >= 2) ? 2 : 1
    const type = closer.ch === '~' ? 'strikethrough' : use === 2 ? 'strong' : 'em'
    const wrapped: Cell = {node: {type, children: flatten(o.cell.next, closer.cell)}, raw: '', prev: o.cell, next: closer.cell}
    o.cell.next = wrapped
    closer.cell.prev = wrapped
    o.above = closer
    closer.below = o
    o.n -= use
    closer.n -= use
    o.cell.raw = o.ch.repeat(o.n)
    closer.cell.raw = closer.ch.repeat(closer.n)
    if (!o.n) (unstack(o), unlink(o.cell))
    if (!closer.n) {
      const next: Delim | null = closer.above
      unstack(closer)
      unlink(closer.cell)
      closer = next
    }
  }
}

const TRAILING_MARK = /[.,;:!?"'\u201c\u201d\u2018\u2019\u00bb\u203a\u2026]/

// A closing bracket with no partner in the address is the end of the words round it, as in (see https://example.com),
// [https://example.com] or {https://example.com}, so it stays text; one that closes a bracket in the address stays in.
const OPENER: Record<string, string> = {')': '(', ']': '[', '}': '{'}

function trimUrl(url: string) {
  for (;;) {
    const last = url[url.length - 1]
    const open = OPENER[last]
    const unbalanced = !!open && url.split(open).length < url.split(last).length
    if (!TRAILING_MARK.test(last) && !unbalanced) return url
    url = url.slice(0, -1)
  }
}

function bareLinks(value: string): Inline[] {
  const out: Inline[] = []
  let from = 0
  for (const m of value.matchAll(BARE)) {
    const href = trimUrl(m[0])
    if (!/:\/\/./.test(href) || unsafeHref(href)) continue
    if (m.index > from) out.push(text(value.slice(from, m.index)))
    out.push({type: 'link', href, children: [text(href)]} as Inline)
    from = m.index + href.length
  }
  if (from < value.length) out.push(text(value.slice(from)))
  return out
}

function linkBare(nodes: Inline[]): Inline[] {
  return nodes.flatMap((n) => {
    if (n.type === 'text') return bareLinks(n.value ?? '')
    if (OPAQUE.has(n.type) || !n.children) return [n]
    return [{...n, children: linkBare(n.children)}]
  })
}

export function parseInline(s: string, resolve: Resolve, depth = 0): Inline[] {
  // Where a run of n backticks first found no closing run of n after it. A run further on has fewer runs after it, so it
  // finds none either; a run before it may still close, so a stray ` later in the line keeps `code` before it a code span.
  const failedCode = new Map<number, number>()
  // A tag with no closing tag after it has none after any later one either, so the search is not run again.
  const unclosed = new Set<string>()

  function codeAt(i: number) {
    const n = runAt(s, i, '`')
    if (i >= (failedCode.get(n) ?? Infinity)) return null
    for (let j = s.indexOf('`', i + n); j !== -1; j = s.indexOf('`', j + runAt(s, j, '`'))) {
      if (runAt(s, j, '`') !== n) continue
      const raw = s.slice(i + n, j).replace(/\n/g, ' ')
      const value = raw.length > 1 && raw.startsWith(' ') && raw.endsWith(' ') && raw.trim() ? raw.slice(1, -1) : raw
      return {value, next: j + n}
    }
    failedCode.set(n, Math.min(i, failedCode.get(n) ?? Infinity))
    return null
  }

  const closes = new Map<number, number>()
  const openings: number[] = []
  for (let j = 0; j < s.length; ) {
    if (s[j] === '\\') j += 2
    else if (s[j] === '`') j = codeAt(j)?.next ?? j + runAt(s, j, '`')
    else {
      if (s[j] === '[') openings.push(j)
      else if (s[j] === ']' && openings.length) closes.set(openings.pop()!, j)
      j++
    }
  }

  // Inside [[…]] a backslash keeps a | [ ] or backslash that is part of the title (as export writes it, wikiWords in
  // markdown-out.ts); a backslash before anything else stays as typed.
  function wikiAt(i: number) {
    let inner = ''
    let pipe = -1
    let j = i + 2
    for (; j < s.length && !s.startsWith(']]', j); j++) {
      const c = s[j]
      if (c === '[' || c === '\n') return null
      if (c === '\\' && WIKI_ESCAPED.test(s[j + 1] ?? '')) inner += s[++j]
      else {
        if (c === '|' && pipe === -1) pipe = inner.length
        inner += c
      }
    }
    if (!s.startsWith(']]', j)) return null
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim()
    if (!target) return null
    const alias = pipe === -1 ? undefined : inner.slice(pipe + 1).trim()
    const docId = resolve(target)
    return {node: {type: 'wikilink', target, ...(docId && {docId}), ...(alias && {alias}), children: [text(alias || target)]} as Inline, next: j + 2}
  }

  function destAt(i: number) {
    const limit = Math.min(s.length, i + MAX_DEST)
    if (s[i] === '<') {
      let k = i + 1
      while (k < limit && s[k] !== '>' && s[k] !== '\n') k += escapedAt(s, k) ? 2 : 1
      return s[k] === '>' ? {href: unescaped(s.slice(i + 1, k)), next: k + 1} : null
    }
    let level = 0
    let j = i
    for (; j < limit; j++) {
      const c = s.charCodeAt(j)
      if (escapedAt(s, j)) j++
      else if (c <= 32 || (c === 41 && level-- === 0)) break
      else if (c === 40 && ++level > MAX_PARENS) return null
    }
    return j < limit || j === s.length ? {href: unescaped(s.slice(i, j)), next: j} : null
  }

  function linkAt(i: number) {
    const end = closes.get(i)
    if (end === undefined || s[end + 1] !== '(' || depth >= MAX_DEPTH) return null
    const d = destAt(end + 2)
    if (!d?.href) return null
    TITLE_END.lastIndex = d.next
    if (!TITLE_END.test(s)) return null
    const next = TITLE_END.lastIndex
    return {href: d.href, label: parseInline(s.slice(i + 1, end), resolve, depth + 1), next}
  }

  const head: Cell = {node: null, raw: '', prev: null, next: null}
  let tail = head
  let first: Delim | null = null
  let top: Delim | null = null
  let buf = ''
  const append = (cell: Cell) => {
    cell.prev = tail
    tail.next = cell
    tail = cell
  }
  const flush = () => {
    if (buf) append({node: null, raw: buf, prev: null, next: null})
    buf = ''
  }
  const atoms = (nodes: Inline[]) => {
    flush()
    for (const node of nodes) append({node, raw: '', prev: null, next: null})
  }

  let i = 0
  while (i < s.length) {
    PLAIN.lastIndex = i
    if (PLAIN.test(s)) {
      buf += s.slice(i, PLAIN.lastIndex)
      i = PLAIN.lastIndex
      continue
    }
    const c = s[i]
    if (c === '\\') {
      const escaped = s[i + 1] === '\n' || PUNCT.test(s[i + 1] ?? '')
      buf += escaped ? s[i + 1] : c
      i += escaped ? 2 : 1
      continue
    }
    if (c === '`') {
      const code = codeAt(i)
      const n = runAt(s, i, '`')
      if (code) (atoms([{type: 'code', value: code.value}]), (i = code.next))
      else (buf += '`'.repeat(n)), (i += n)
      continue
    }
    const wiki = s.startsWith('[[', i) ? wikiAt(i) : null
    if (wiki) {
      atoms([wiki.node])
      i = wiki.next
      continue
    }
    const link = c === '[' ? linkAt(i) : c === '!' && s[i + 1] === '[' ? linkAt(i + 1) : null
    if (link) {
      const label = link.label.length ? link.label : [text(link.href)]
      atoms(unsafeHref(link.href) ? label : [{type: 'link', href: link.href, children: label} as Inline])
      i = link.next
      continue
    }
    HTML_OPEN.lastIndex = i
    const tag = c === '<' && depth < MAX_DEPTH ? HTML_OPEN.exec(s)?.[1] : undefined
    if (tag && !unclosed.has(tag)) {
      const inner = i + tag.length + 2
      const k = s.indexOf(`</${tag}>`, inner)
      if (k !== -1) {
        atoms([{type: HTML_MARKS[tag], children: parseInline(s.slice(inner, k), resolve, depth + 1)}])
        i = k + tag.length + 3
        continue
      }
      unclosed.add(tag)
    }
    AUTOLINK.lastIndex = i
    const auto = c === '<' ? AUTOLINK.exec(s) : null
    if (auto) {
      atoms([unsafeHref(auto[1]) ? text(auto[1]) : ({type: 'link', href: auto[1], children: [text(auto[1])]} as Inline)])
      i = AUTOLINK.lastIndex
      continue
    }
    const n = c === '*' || c === '_' || c === '~' ? runAt(s, i, c) : 0
    if (!n || (c === '~' && n < 2)) {
      buf += n ? c.repeat(n) : c
      i += n || 1
      continue
    }
    const before = charBefore(s, i)
    const after = charAt(s, i + n)
    const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
    const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
    flush()
    const cell: Cell = {node: null, raw: c.repeat(n), prev: null, next: null}
    append(cell)
    const d: Delim = {ch: c, n, run: n, at: i, cell, below: top, above: null, open: c === '_' ? left && (!right || isPunct(before)) : left, close: c === '_' ? right && (!left || isPunct(after)) : right}
    cell.delim = d
    if (top) top.above = d
    top = d
    first ??= d
    i += n
  }
  flush()
  emphasis(first)
  const out = flatten(head.next, null)
  return depth ? out : linkBare(out)
}
