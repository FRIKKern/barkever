import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Block, Conflict, Note} from '../lib/model.ts'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import {when} from '../lib/when.ts'
import type {World} from './world.ts'

class Quiet extends BroadcastChannel {
  constructor(name: string) {
    super(name)
    ;(this as unknown as {unref(): void}).unref()
  }
}
const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, BroadcastChannel: Quiet})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {ConflictView, apart, differs} = await import('./ConflictView.tsx')
const {nameReplica} = await import('../replica/db.ts')
await unregister()
nameReplica('barkever-conflict-words-test')
const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})

const AT = '2026-12-01T09:30:00Z'
const EARLIER = '2026-12-01T08:15:00Z'
const DAY_BEFORE = '2026-11-30T09:30:00Z'
const para = (id: string, text: string): Block => ({id, type: 'paragraph', text})
const copy = (key: string, by: string, at: string, words: string, clash: string[]): Conflict => ({_key: key, by, at, title: words, tags: ['old'], body: {blocks: [para('b1', words), para('b2', 'Same.'), para('b3', words)]}, clash})
const note = (conflicts: Conflict[]): Note => ({id: 'n1', title: 'Mine', notebook: null, tags: [], blocks: [para('b1', 'Mine.'), para('b2', 'Same.'), para('b3', 'Mine too.')], links: [], updatedAt: AT, rev: 'r', conflicts, gen: 0})
const lib = {notes: [], notebooks: []}
const w = {lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World

async function start(t: {after: (fn: () => Promise<void>) => void}, conflicts: Conflict[]) {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const root = createRoot(host as unknown as Element)
  const writes: ((ok: boolean | undefined) => void)[] = []
  const show = (list: Conflict[]) =>
    act(() =>
      root.render(
        createElement(RouterContextProvider, {
          router,
          children: createElement(ConflictView, {note: note(list), w, s: {}, onKeep: () => {}, onGone: () => {}, act: () => new Promise<boolean | undefined>((done) => writes.push(done))}),
        }),
      ),
    )
  t.after(() => act(async () => root.unmount()))
  await show(conflicts)
  await act(() => void ((document.querySelector('[data-testid=conflict]') as unknown as HTMLDetailsElement).open = true))
  return {show, writes}
}

const all = (sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as unknown as HTMLElement[]
const named = (el: HTMLElement) =>
  el
    .getAttribute('aria-labelledby')!
    .split(' ')
    .map((id) => document.getElementById(id)!.textContent)
    .join(' ')

test('what differs is said in words, not only by colour', () => {
  const blocks = [para('b1', 'x'), para('b2', 'y'), para('b3', 'z')]
  assert.equal(differs(new Set(['title', 'tags', 'body:b1', 'body:b3']), blocks), 'Differs here: title, tags, 2 places in the text.')
  assert.equal(differs(new Set(['notebook', 'body:b2']), blocks), 'Differs here: notebook, 1 place in the text.')
  assert.equal(differs(new Set(['body:gone']), blocks), '', 'a block this version does not have is not counted')
  assert.equal(differs(new Set(), blocks), '')
})

test('each version says what differs in it, inside its own group, and only the blocks that differ are marked', async (t) => {
  await start(t, [copy('a', 'dev-x', AT, 'From the phone', ['title', 'body:b1']), copy('b', 'dev-y', AT, 'From the laptop', ['tags', 'body:b3'])])
  const said = (testid: string) => all(`[data-testid=${testid}]`).map((col) => all('[data-testid=kb-differs]', col).map((x) => x.textContent))
  assert.deepEqual(said('conflict-mine'), [['Differs here: title, tags, 2 places in the text.']])
  assert.deepEqual(said('conflict-other').sort(), [['Differs here: tags, 1 place in the text.'], ['Differs here: title, 1 place in the text.']])
  for (const col of all('[data-testid=conflict-other]')) assert.equal(all('[data-testid=kb-differs]', col)[0].closest('[role=group]'), col)
  const marked = (testid: string) => all(`[data-testid=${testid}] [data-block-id]`).filter((b) => b.matches('[data-clash]')).map((b) => b.dataset.blockId)
  assert.deepEqual(marked('conflict-mine'), ['b1', 'b3'])
  assert.deepEqual(marked('conflict-other').sort(), ['b1', 'b3'])
})

test('earlier versions say what they are, one or many', async (t) => {
  const latest = copy('a', 'dev-x', AT, 'Phone now', ['title'])
  const v = await start(t, [latest, copy('a0', 'dev-x', EARLIER, 'Phone before', ['title'])])
  assert.deepEqual(all('.kb-earlier > summary').map((s) => s.textContent), ['1 earlier version'])
  await v.show([latest, copy('a0', 'dev-x', EARLIER, 'Phone before', ['title']), copy('a1', 'dev-x', EARLIER, 'Phone first', ['title'])])
  assert.deepEqual(all('.kb-earlier > summary').map((s) => s.textContent), ['2 earlier versions'])
})

test('after Keep, focus lands on the next Keep, and its name says which version it keeps, numbered only while another shares its date', async (t) => {
  const phone = copy('a', 'dev-x', AT, 'From the phone', ['title'])
  const earlier = copy('a0', 'dev-x', EARLIER, 'Phone before', ['title'])
  const v = await start(t, [phone, earlier])
  const keep = all('[data-testid=keep-version]').find((b) => !b.closest('details:not([open])'))!
  assert.equal(when(AT), when(EARLIER), 'both fall on a past day, so both show only the date')
  assert.equal(named(keep), `Keep this Other version · ${when(AT)} · copy 1 of 2`)
  await act(() => (keep.focus(), keep.click()))
  await act(async () => v.writes[0](true))
  await v.show([earlier])
  const on = document.activeElement as unknown as HTMLElement
  assert.equal(on.dataset.testid, 'keep-version')
  assert.equal(named(on), `Keep this Other version · ${when(EARLIER)}`)
  assert.equal(on.getAttribute('aria-describedby'), null, 'the version is in the name, not said twice')
})

test('only labels that collide get a copy number, counted in the order shown', () => {
  assert.deepEqual(apart(['A · 09:30', 'B · 09:30', 'A · 08:15']), ['', '', ''])
  assert.deepEqual(apart(['A · 09:30', 'B · 09:30', 'A · 09:30', 'A · 09:30']), [' · copy 1 of 3', '', ' · copy 2 of 3', ' · copy 3 of 3'])
  assert.deepEqual(apart([]), [])
})

test('two versions with the same time get different names on every Keep, Dismiss and group', async (t) => {
  const latest = copy('a', 'dev-x', AT, 'Phone now', ['title'])
  const earlier = copy('a0', 'dev-x', AT, 'Phone before', ['title'])
  await start(t, [latest, earlier, copy('b', 'dev-y', AT, 'From the laptop', ['tags'])])
  const label = `Other version · ${when(AT)}`
  for (const [kind, word] of [['keep', 'Keep this'], ['dismiss', 'Dismiss']]) {
    const names = all(`[data-testid=${kind}-version]`).map(named)
    assert.deepEqual(names, [`${word} ${label} · copy 1 of 3`, `${word} ${label} · copy 2 of 3`, `${word} ${label} · copy 3 of 3`])
  }
  const groups = all('[data-testid=conflict-other]').map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)
  assert.equal(new Set(groups).size, 3, 'each group is named apart')
  assert.deepEqual(all('[data-testid=conflict-other] .kb-label').map((l) => l.firstChild!.textContent), [label, label, label], 'the shown label stays the same')
})

test('versions with different times keep their names as they were', async (t) => {
  await start(t, [copy('a', 'dev-x', AT, 'From the phone', ['title']), copy('b', 'dev-y', DAY_BEFORE, 'From the laptop', ['tags'])])
  assert.deepEqual(all('[data-testid=keep-version]').map(named), [`Keep this Other version · ${when(AT)}`, `Keep this Other version · ${when(DAY_BEFORE)}`])
  assert.deepEqual(all('[data-testid=dismiss-version]').map(named), [`Dismiss Other version · ${when(AT)}`, `Dismiss Other version · ${when(DAY_BEFORE)}`])
})

test('the highlight bar takes no space: a changed list, code block or title keeps its own padding', async () => {
  const {readFileSync} = await import('node:fs')
  const css = readFileSync(new URL('../styles/conflict.css', import.meta.url), 'utf8')
  const rule = css.split('}').find((r) => r.includes('[data-clash]'))
  assert.ok(rule, 'conflict.css styles [data-clash]')
  assert.match(rule, /box-shadow:/, 'the bar is a shadow, so it takes no space')
  assert.doesNotMatch(rule, /padding/, 'no padding: it would override list, code and title padding (specificity 0,3,0)')
})

// The bar is a box-shadow on the [data-clash] block. An inset shadow is painted under the block's children, so a
// changed checklist hid it: each item starts with an opaque .cb box at the block's left edge. This reads the rules
// the conflict view really uses and works out, in px, where the bar and the first checkbox lie across the block.
const SHEETS = ['editor.css', 'conflict.css']
async function cssModel() {
  const {readFileSync} = await import('node:fs')
  const space = (JSON.parse(readFileSync(new URL('../../../design/tokens.json', import.meta.url), 'utf8')) as {space: Record<string, string>}).space
  const ruleList = SHEETS.flatMap((file) =>
    [...readFileSync(new URL(`../styles/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
      selectors: sel.split(',').map((x) => x.trim()),
      decls: Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])),
    })),
  )
  // Later sheet, later rule wins: conflict.css rules all start with .kb-col or .keep-both, so they outrank editor.css.
  const decls = (match: (selector: string) => boolean) => Object.assign({}, ...ruleList.filter((r) => r.selectors.some(match)).map((r) => r.decls)) as Record<string, string>
  return {decls, space}
}
function px(value: string | undefined, space: Record<string, string>): number {
  if (value === undefined || value === '0') return 0
  const token = value.match(/^var\(--([\w-]+)\)$/)
  const v = token ? space[token[1]] : value
  const m = v?.match(/^(-?\d*\.?\d+)px$/)
  if (!m) throw new Error(`cannot read "${value}" as px`)
  return Number(m[1])
}
// One value from a padding or margin shorthand (1 to 4 values), or its own longhand, which wins when set later.
const left = (d: Record<string, string>, prop: 'padding' | 'margin') => {
  const order = Object.keys(d)
  const long = `${prop}-left`
  if (long in d && (!(prop in d) || order.indexOf(long) > order.indexOf(prop))) return d[long]
  if (!(prop in d)) return undefined
  const parts = d[prop].split(/\s+(?![^(]*\))/)
  return parts[3] ?? parts[1] ?? parts[0]
}
// Where the bar lies across the block, in px from the block's left border edge: [from, to).
function barSpan(shadow: string, space: Record<string, string>): [number, number] {
  if (/,(?![^(]*\))/.test(shadow)) throw new Error(`one shadow only: "${shadow}"`)
  const words = shadow.replace(/var\(--c-[\w-]+\)/, '').trim().split(/\s+/)
  const inset = words[0] === 'inset'
  const [x, , blur = '0', spread = '0'] = inset ? words.slice(1) : words
  const [dx, b, s] = [px(x, space), px(blur, space), px(spread, space)]
  if (b !== 0 || s !== 0) throw new Error(`the bar is a hard edge with no blur or spread: "${shadow}"`)
  if (inset && dx > 0) return [0, dx]
  if (!inset && dx < 0) return [dx, 0]
  throw new Error(`the bar is not on the block's left edge: "${shadow}"`)
}

test('the highlight bar lies beside a changed task item’s checkbox, never under it', async () => {
  const {decls, space} = await cssModel()
  const clash = (s: string) => s.includes('[data-clash]')
  const bar = barSpan(decls((s) => s === '.kb-col .blocks [data-clash]')['box-shadow'], space)
  // The changed checklist is ul.tasks[data-clash]; its first item is a flex row whose first box is .cb.
  const list = decls((s) => s === '.blocks ul.tasks' || (clash(s) && s.endsWith('[data-clash]')))
  const item = decls((s) => s === '.blocks ul.tasks > li' || (clash(s) && / li$/.test(s)))
  const box = decls((s) => s === '.blocks .cb' || (clash(s) && s.endsWith('.cb')))
  const from = px(left(list, 'padding'), space) + px(list['border-left-width'], space) + px(left(item, 'margin'), space) + px(left(item, 'padding'), space) + px(left(box, 'margin'), space)
  const checkbox = [from, from + px(box.width, space)]
  assert.ok(checkbox[1] > checkbox[0], 'the checkbox has a width')
  assert.ok(bar[1] <= checkbox[0] || bar[0] >= checkbox[1], `the bar [${bar}] and the checkbox [${checkbox}] overlap, so the bar is hidden behind the checkbox`)
  // The bar is drawn outside the block, in the column's padding: it must fit there and nothing may clip it.
  const col = decls((s) => s === '.kb-col')
  assert.ok(-bar[0] <= px(left(col, 'padding'), space), `the bar (${-bar[0]}px) fits in the column's left padding`)
  for (const sel of ['.kb-col', '.kb-col .blocks', '.blocks'])
    for (const p of ['overflow', 'overflow-x', 'contain', 'clip-path'])
      assert.ok(!(p in decls((s) => s === sel)) || /^(visible|none)$/.test(decls((s) => s === sel)[p]), `${sel} sets ${p}, which could clip the bar`)
})

test('the guard reads where a bar lies and throws on what it cannot read', () => {
  const space = {'sp-hair': '2px', 'sp-1': '4px'}
  assert.deepEqual(barSpan('-2px 0 0 var(--c-warn-fg)', space), [-2, 0])
  assert.deepEqual(barSpan('inset 2px 0 0 var(--c-warn-fg)', space), [0, 2])
  assert.throws(() => barSpan('2px 0 0 var(--c-warn-fg)', space), /not on the block's left edge/)
  assert.throws(() => barSpan('-2px 0 4px var(--c-warn-fg)', space), /no blur or spread/)
  assert.throws(() => barSpan('-2px 0 0 var(--c-warn-fg), 0 1px 0 red', space), /one shadow only/)
  assert.throws(() => barSpan('calc(-1 * var(--sp-hair)) 0 0 var(--c-warn-fg)', space), /cannot read/)
  assert.equal(px('var(--sp-1)', space), 4)
})

test('a changed checklist is marked on its ul.tasks, and each item starts with its .cb box', async (t) => {
  const theirs: Block = {id: 'b1', type: 'list', task: true, items: [{checked: true, text: 'Pack boots'}, {text: 'Pack socks'}]}
  const changed: Conflict = {_key: 'a', by: 'dev-x', at: AT, title: 'Mine', body: {blocks: [theirs, para('b2', 'Same.')]}, clash: ['body:b1']}
  await start(t, [changed])
  const marked = all('[data-testid=conflict-other] [data-clash]')
  assert.equal(marked.length, 1)
  assert.ok(marked[0].matches('ul.tasks'), `the marked block is ${marked[0].tagName.toLowerCase()}.${marked[0].className}, which the CSS guard above does not model`)
  for (const li of all(':scope > li', marked[0])) assert.ok((li.firstElementChild as unknown as HTMLElement).matches('.cb'), 'each item starts with its checkbox')
})
