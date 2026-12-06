export type Needle = {name: string; value: string}

const SHORTEST_SECRET = 16
const SECRET_NAME = /\b[A-Z][A-Z0-9_]*_(?:TOKEN|SECRET|KEY|PASSWORD)\b/g
const TOKEN_SHAPE = /bp[a-z]{1,6}_[A-Za-z0-9_-]{43}/
const TOKEN_SHAPES = new RegExp(TOKEN_SHAPE, 'g')
// A token shape at each place one starts, overlapping or not; its length is bounded, so the scan is linear.
const TOKEN_STARTS = new RegExp(`(?=(${TOKEN_SHAPE.source}))`, 'g')

export const secretNames = (sources: string[]) => [...new Set(sources.flatMap((s) => [...s.matchAll(SECRET_NAME)].map(([name]) => name)))].sort()

export function secretNeedles(names: string[], env: Record<string, string | undefined>) {
  const set = names.flatMap((name) => (env[name] ? [{name, value: env[name]}] : []))
  return {needles: set.filter(({value}) => value.length >= SHORTEST_SECRET), short: set.filter(({value}) => value.length < SHORTEST_SECRET).map(({name}) => name)}
}

/**
 * `label` with every needle masked: the spans of every needle's every match are found on the original text first, a
 * span inside another is dropped, and spans that overlap are joined, so no part of any needle shows whatever the
 * needles share (one inside another masks as the longer one, <B>; two that overlap mask as one, <A+B>). A bp token
 * shape is found on the original text in the same pass, so a needle that is a token's start cannot hide the token's rest.
 */
export function masked(needles: Needle[], label: string) {
  const spans: {start: number; end: number; name: string}[] = []
  for (const {name, value} of needles) {
    if (!value) continue
    for (let at = label.indexOf(value); at !== -1; at = label.indexOf(value, at + 1)) spans.push({start: at, end: at + value.length, name})
  }
  // Every token shape, overlapping ones too (one starting inside another): a lookahead finds a match at each start.
  for (const m of label.matchAll(TOKEN_STARTS)) spans.push({start: m.index, end: m.index + m[1].length, name: 'bp token shape'})
  spans.sort((a, b) => a.start - b.start || b.end - a.end)
  let out = ''
  let from = 0
  for (let i = 0; i < spans.length; ) {
    let {start, end} = spans[i]
    const names = [spans[i].name]
    for (i++; i < spans.length && spans[i].start < end; i++) {
      // Inside the span so far: dropped. Reaching past it: joined, its name added.
      if (spans[i].end > end) (end = spans[i].end), names.includes(spans[i].name) || names.push(spans[i].name)
    }
    out += `${label.slice(from, start)}<${names.join('+')}>`
    from = end
  }
  return out + label.slice(from)
}

export const exactLeaks = (needles: Needle[], where: string, text: string) => needles.filter((n) => text.includes(n.value)).map((n) => `${masked(needles, where)}: ${n.name}`)

const without = (text: string, known: string[]) => known.filter((k) => k.length >= SHORTEST_SECRET).reduce((t, k) => t.replaceAll(k, ' '), text)

export const leaks = (needles: Needle[], where: string, text: string, known: string[] = []) => [
  ...exactLeaks(needles, where, text),
  ...(TOKEN_SHAPE.test(without(text, known)) ? [`${masked(needles, where)}: a bp token shape`] : []),
]
