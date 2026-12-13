import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import tokens from '../../../design/tokens.json' with {type: 'json'}

// WCAG 1.4.3 (text 4.5:1) and 1.4.11 (UI parts, focus rings and graphics a reader needs, 3:1),
// checked on the pairs the app really paints: the colour each rule names, on the ground it sits on.
// A selector, property or colour this file cannot read throws, so a renamed rule never passes quietly.

type Theme = 'light' | 'dark'
type Side = string | {css: [file: string, selector: string, prop: string]}
type Pair = {fg: Side; bg: Side; min: 3 | 4.5; where: string}

const DIR = new URL('.', import.meta.url)
const SHEETS = readdirSync(DIR).filter((f) => f.endsWith('.css'))
const sheet = (file: string) => readFileSync(new URL(file, DIR), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

export function rules(css: string): {selectors: string[]; decls: Record<string, string>}[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
    selectors: sel.split(',').map((s) => s.trim()),
    decls: Object.fromEntries(
      body
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
    ),
  }))
}

function cssToken(file: string, selector: string, prop: string): string {
  const hit = rules(sheet(file)).filter((r) => r.selectors.includes(selector) && prop in r.decls)
  if (hit.length === 0) throw new Error(`${file}: no rule "${selector}" sets ${prop}`)
  const rule = hit.at(-1)!
  const value = rule.decls[prop]
  // One var(--token), and no other function in the value (a shorthand like `2px solid var(--x)` is fine): a token
  // wrapped in color-mix, oklch(from …) or the like throws instead of passing as the bare token.
  const m = value.match(/var\(--([\w-]+)\)/)
  if (!m || !(m[1] in tokens.light) || value.replace(m[0], '').includes('('))
    throw new Error(`${file}: "${selector}" ${prop} is "${value}", not a colour token`)
  // A filter, blend or partial opacity on the same rule changes the painted colour, which this file cannot compute.
  for (const p of ['filter', 'mix-blend-mode'])
    if (p in rule.decls && rule.decls[p] !== 'none') throw new Error(`${file}: "${selector}" also sets ${p}: "${rule.decls[p]}", which this file cannot read`)
  if ('opacity' in rule.decls && Number(rule.decls.opacity) !== 1)
    throw new Error(`${file}: "${selector}" also sets opacity: "${rule.decls.opacity}", which this file cannot read`)
  return m[1]
}

const side = (s: Side) => (typeof s === 'string' ? s : cssToken(...s.css))

function rgb(theme: Theme, token: string): number[] {
  const value = (tokens[theme] as Record<string, string>)[token]
  if (value === undefined) throw new Error(`${theme}: no token ${token}`)
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${theme} ${token}: cannot read "${value}" as #rrggbb`)
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
}

const channel = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = ([r, g, b]: number[]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
export function ratio(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const css = (file: string, selector: string, prop: string): Side => ({css: [file, selector, prop]})
const text = (fg: Side, bgs: Side[], where: string): Pair[] => bgs.map((bg) => ({fg, bg, min: 4.5, where}))
const part = (fg: Side, bgs: Side[], where: string): Pair[] => bgs.map((bg) => ({fg, bg, min: 3, where}))

const LIST = css('shell.css', '.list', 'background')
const SIDEBAR = css('shell.css', '.sidebar', 'background')
const EDITOR = css('shell.css', '.editor', 'background')
const RAIL = css('shell.css', '.rail', 'background')
const ROW_HOVER = css('list.css', '.row:hover', 'background')
const ROW_SEL = css('list.css', '.row.sel', 'background')
const ROWS = [LIST, ROW_HOVER, ROW_SEL]
// The note's own text fields. Each sets outline: 0 and must show the ring again on focus.
const EDITABLE = ['.doc-title', '.held', 'bp-paper-canvas .ProseMirror[contenteditable]']
const NOTEBOOKS = Object.keys(tokens.light).filter((k) => k.startsWith('nb-'))

export const PAIRS: Pair[] = [
  // Note list rows: title, untitled, snippet line, time, conflict badge, link count.
  ...text(css('base.css', 'body', 'color'), ROWS, 'row title'),
  ...text(css('list.css', '.row-title.untitled', 'color'), ROWS, 'untitled row title'),
  ...text(css('list.css', '.row-date', 'color'), ROWS, 'row time'),
  ...text(css('list.css', '.row-bot', 'color'), ROWS, 'row snippet'),
  ...text(css('base.css', '.lk', 'color'), ROWS, 'row link count'),
  ...text(css('base.css', '.lk.hub', 'color'), ROWS, 'row link count, hub'),
  ...text(css('conflict.css', '.row-clash', 'color'), [css('conflict.css', '.row-clash', 'background')], 'row «versions» badge'),
  ...text(css('list.css', '.list-h', 'color'), [LIST], 'list heading'),
  ...text(css('list.css', '.search input::placeholder', 'color'), [css('list.css', '.search', 'background')], 'search placeholder'),
  // Notebook dot: in a row it is the only visible sign of the notebook (the name is its title).
  ...NOTEBOOKS.flatMap((nb) => part(nb, [...ROWS, SIDEBAR, EDITOR, RAIL, 'c-raised', 'c-bg'], 'notebook dot')),
  // Sidebar: notebooks, Today, counts, headings, tags, footer.
  ...text(css('sidebar.css', '.si', 'color'), [SIDEBAR, css('sidebar.css', '.si:hover', 'background')], 'sidebar notebook / Today'),
  ...text(css('sidebar.css', '.si.on', 'color'), [css('sidebar.css', '.si.on', 'background')], 'sidebar open notebook'),
  ...text(css('sidebar.css', '.si .n', 'color'), [SIDEBAR, css('sidebar.css', '.si:hover', 'background'), css('sidebar.css', '.si.on', 'background')], 'sidebar count'),
  ...text(css('sidebar.css', '.side-h', 'color'), [SIDEBAR], 'sidebar heading'),
  ...text(css('sidebar.css', '.side-foot', 'color'), [SIDEBAR], 'sidebar footer'),
  ...text(css('base.css', '.tag', 'color'), [css('base.css', '.tag', 'background')], 'tag badge'),
  ...text(css('sidebar.css', '.tags a.on', 'color'), [css('sidebar.css', '.tags a.on', 'background')], 'open tag'),
  ...text(css('sidebar.css', '.tags .more-tags', 'color'), [SIDEBAR], 'more tags'),
  ...text(css('base.css', 'kbd', 'color'), [css('base.css', 'kbd', 'background')], 'key hint (T, M, ⌘K)'),
  ...part(css('sidebar.css', '.side-foot .dot', 'background'), [SIDEBAR], 'synced dot'),
  // Editor and the Today note: crumb, «Edited …», save state, placeholders, chips, links.
  ...text(css('editor.css', '.crumb', 'color'), [EDITOR], 'editor crumb'),
  ...text(css('editor.css', '.doc-meta', 'color'), [EDITOR], 'editor «Edited …» line'),
  ...text(css('editor.css', '.saved', 'color'), [EDITOR], 'save state'),
  ...text('c-del-fg', [EDITOR], 'Couldn’t save (by token: its class is being renamed in #170)'),
  ...text('c-warn-fg', [EDITOR], 'save not yet checked (#170)'),
  ...text(css('editor.css', '.doc-title::placeholder', 'color'), [EDITOR], 'title placeholder'),
  ...text(css('editor.css', '.tag-add::placeholder', 'color'), [EDITOR, css('editor.css', '.tag-add:focus', 'background')], 'add-tag placeholder'),
  ...text(css('editor.css', '.nbchip', 'color'), [EDITOR, css('editor.css', '.nbchip.pick:hover', 'background')], 'notebook chip'),
  ...text(css('editor.css', '.wl', 'color'), [css('editor.css', '.wl', 'background')], 'note link'),
  ...text(css('editor.css', '.wl:hover', 'color'), [css('editor.css', '.wl:hover', 'background')], 'note link, hover'),
  ...text(css('editor.css', '.blocks li.done > .li-t', 'color'), [EDITOR], 'done task'),
  ...text(css('ai-edit.css', '.ai-src', 'color'), [css('ai-edit.css', '.ai-src', 'background')], 'AI source badge'),
  ...text(css('ask.css', '.cite', 'color'), [css('ask.css', '.cite', 'background')], 'citation badge'),
  // Buttons that are enabled read as enabled.
  ...text(css('base.css', '.btn', 'color'), [SIDEBAR, LIST, EDITOR, RAIL, 'c-raised', 'c-bg', 'c-warn-bg'], 'button label'),
  ...text(css('base.css', '.btn.primary', 'color'), [css('base.css', '.btn.primary', 'background')], 'primary button'),
  ...part(css('base.css', '.icon-btn', 'color'), [SIDEBAR, LIST, EDITOR, RAIL, 'c-raised', 'c-bg'], 'icon button'),
  // Focus ring, checkboxes, the selected-row bar.
  ...part(
    css('base.css', ':focus-visible', 'outline'),
    [SIDEBAR, LIST, EDITOR, RAIL, 'c-raised', 'c-bg', 'c-hover', ROW_SEL, 'c-warn-bg', 'c-accent-soft'],
    'focus ring',
  ),
  // The title and body put the ring back over their own outline: 0; it sits on the editor ground.
  ...EDITABLE.flatMap((e) => part(css('editor.css', `${e}:focus-visible`, 'outline'), [EDITOR], `focus ring on ${e}`)),
  ...part(css('list.css', '.search:focus-within', 'border-color'), [css('list.css', '.search', 'background')], 'search focus border'),
  ...part(css('editor.css', '.blocks .cb', 'border'), [css('editor.css', '.blocks .cb', 'background')], 'checkbox edge'),
  ...part(css('board.css', '.tk .cb i', 'border'), [css('board.css', '.tk .cb i', 'background')], 'task box edge'),
  // Kept versions: the bar beside a part that differs is drawn outside it, on the column, next to the mark.
  ...part(
    css('conflict.css', '.kb-col .blocks [data-clash]', 'box-shadow'),
    [css('conflict.css', '.kb-col', 'background'), css('conflict.css', '.kb-col .blocks [data-clash]', 'background')],
    'kept-version highlight bar',
  ),
  // Rail graph: labels, including the ones dimmed while another note is pointed at.
  ...text(css('rail.css', '.g-node text', 'fill'), [RAIL], 'graph label'),
  ...text(css('rail.css', 'svg.hov .g-node:not(.on) text', 'fill'), [RAIL], 'graph label, dimmed'),
  ...text(css('rail.css', '.cluster svg.hov .cl-labels text:not(.on):not(.c)', 'fill'), [RAIL], 'cluster label, dimmed'),
]

export function shortfalls(pairs: Pair[]): string[] {
  return (['light', 'dark'] as const).flatMap((theme) =>
    pairs.flatMap(({fg, bg, min, where}) => {
      try {
        const [f, b] = [side(fg), side(bg)]
        const r = ratio(rgb(theme, f), rgb(theme, b))
        return r < min ? [`${theme} ${f} on ${b} ${r.toFixed(2)} < ${min}: ${where}`] : []
      } catch (e) {
        return [`${theme} cannot read ${where}: ${(e as Error).message}`]
      }
    }),
  )
}

// Fading with opacity cannot be read off a token, so it is only allowed where nothing needs reading:
// disabled controls (exempt), scrims, edge lines, node dots, and the decorative ↗ before a note link.
const FADE_OK = [/:disabled$/, /scrim$/, /\.g-edge(:not\(\.on\))?$/, /\.mp-edges$/, / > circle$/, /::before$/]

export function fadedText(css: string): string[] {
  return rules(css).flatMap(({selectors, decls}) => {
    const o = decls.opacity
    if (o === undefined || Number(o) === 0 || Number(o) === 1) return []
    if (Number.isNaN(Number(o))) throw new Error(`cannot read opacity "${o}" on ${selectors.join(', ')}`)
    return selectors.filter((s) => !FADE_OK.some((ok) => ok.test(s))).map((s) => `${s} { opacity: ${o} }`)
  })
}

test('the reader finds rules, tokens and opacity, and throws on what it cannot read', () => {
  assert.deepEqual(rules('.a, .b:hover { color: var(--c-muted); opacity: .4 }')[0], {selectors: ['.a', '.b:hover'], decls: {color: 'var(--c-muted)', opacity: '.4'}})
  assert.throws(() => cssToken('base.css', '.no-such-rule', 'color'), /no rule/)
  assert.throws(() => cssToken('base.css', '.btn', 'height'), /not a colour token/)
  assert.deepEqual(shortfalls([{fg: css('base.css', '.no-such-rule', 'color'), bg: 'c-bg', min: 4.5, where: 'x'}]).length, 2)
  assert.throws(() => rgb('light', 'no-such-token'), /no token/)
  assert.throws(() => rgb('light', 'shadow-pop'), /cannot read/)
  assert.throws(() => fadedText('.x { opacity: var(--fade) }'), /cannot read opacity/)
  assert.deepEqual(fadedText('svg.hov .g-node:not(.on) { opacity: .28 }'), ['svg.hov .g-node:not(.on) { opacity: .28 }'])
  assert.deepEqual(fadedText('.a:disabled { opacity: .4 } .b > circle { opacity: .28 } .c { opacity: 0 }'), [])
  assert.equal(ratio([0, 0, 0], [255, 255, 255]), 21)
})

test('every listed text pair reaches 4.5:1 and every UI pair 3:1, in light and dark (WCAG 1.4.3, 1.4.11)', () => {
  assert.ok(PAIRS.length > 100)
  assert.deepEqual(shortfalls(PAIRS), [])
})

// WCAG 2.4.7: a focused field shows where focus is. An outline or box-shadow, never a border, so focus moves nothing.
export function focusRing(css: string, selector: string): string[] {
  const decls = Object.assign({}, ...rules(css).filter((r) => r.selectors.includes(`${selector}:focus-visible`)).map((r) => r.decls))
  const width = (v: string | undefined) => (!v || /^(0|none)\b/.test(v) ? 0 : Number(v.match(/^(\d+(?:\.\d+)?)px\b/)?.[1] ?? 0))
  const shadow = decls['box-shadow'] && decls['box-shadow'] !== 'none'
  const out = width(decls.outline) >= 2 || shadow ? [] : [`${selector}:focus-visible has no outline of 2px or more and no box-shadow`]
  return [...out, ...Object.keys(decls).filter((k) => k.startsWith('border') && k !== 'border-radius').map((k) => `${selector}:focus-visible sets ${k}, which moves the text`)]
}

test('the focus check needs a 2px outline or a box-shadow, and no border', () => {
  assert.deepEqual(focusRing('.a:focus-visible { outline: 2px solid var(--c-accent) }', '.a'), [])
  assert.deepEqual(focusRing('.a:focus-visible { box-shadow: 0 0 0 2px var(--c-accent) }', '.a'), [])
  assert.equal(focusRing('.a { outline: 0 }', '.a').length, 1)
  assert.equal(focusRing('.a:focus-visible { outline: 0 }', '.a').length, 1)
  assert.equal(focusRing('.a:focus-visible { outline: 1px solid var(--c-accent) }', '.a').length, 1)
  assert.equal(focusRing('.a:focus-visible { outline: 2px solid var(--c-accent); border: 1px solid var(--c-accent) }', '.a').length, 1)
})

test('the title, the held body and the body editor show the focus ring (WCAG 2.4.7)', () => {
  assert.deepEqual(EDITABLE.flatMap((e) => focusRing(sheet('editor.css'), e)), [])
})

test('no text is faded with opacity; dimmed labels change colour instead', () => {
  assert.deepEqual(
    SHEETS.flatMap((f) => fadedText(sheet(f)).map((hit) => `${f}: ${hit}`)),
    [],
  )
})
