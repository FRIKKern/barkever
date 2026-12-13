import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Library, Note} from '../lib/model.ts'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import {ZOOMS} from '../lib/map-layout.ts'
import type {World} from './world.ts'

const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
// The map measures its <svg>; happy-dom lays nothing out, so each test says how big the screen is.
const screen = {w: 1200, h: 800}
Object.defineProperty(window.Element.prototype, 'clientWidth', {configurable: true, get: () => screen.w})
Object.defineProperty(window.Element.prototype, 'clientHeight', {configurable: true, get: () => screen.h})
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node, CSS: window.CSS, ResizeObserver: window.ResizeObserver, addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window), IS_REACT_ACT_ENVIRONMENT: true})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {NotesMap} = await import('./NotesMap.tsx')
await unregister()

const AT = '2026-12-01T09:30:00Z'
const note = (id: string, title: string, notebook: string | null, links: string[] = []): Note => ({id, title, notebook, tags: [], blocks: [], links, updatedAt: AT, rev: 'r', conflicts: [], gen: 0})
const NOTES = [
  note('a', 'Alpha', 'nb1', ['b', 'c']),
  note('b', 'Beta', 'nb1', ['a']),
  note('c', 'Gamma', 'nb1'),
  note('d', 'Delta', 'nb2', ['a']),
  note('e', 'Epsilon', 'nb2'),
  note('f', 'Zeta', null),
]
const world = (notes: Note[]): World => {
  const lib: Library = {notes, notebooks: [{id: 'nb1', name: 'Harbor', parent: null}, {id: 'nb2', name: 'Garden', parent: null}]}
  return {lib, links: indexLinks(lib), shelf: shelve(lib.notebooks), trash: [], prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World
}

let histories = 0
async function mount(t: {after: (fn: () => Promise<void>) => void}, opts: {notes?: Note[]; from?: string; w?: number; h?: number; onLeave?: () => void} = {}) {
  screen.w = opts.w ?? 1200
  screen.h = opts.h ?? 800
  const host = document.createElement('div')
  const away = document.createElement('textarea')
  document.body.replaceChildren(host, away)
  // A fresh history index per test, so the map's kept view from one test is not another test's starting view.
  const history = createMemoryHistory({initialEntries: Array.from({length: ++histories}, () => '/')})
  const router = createRouter({routeTree: createRootRoute(), history})
  await act(async () => router.load())
  const root = createRoot(host as unknown as Element)
  const show = (notes: Note[]) => act(async () => root.render(createElement(RouterContextProvider, {router, children: createElement(NotesMap, {w: world(notes), from: opts.from, onLeave: opts.onLeave ?? (() => {})})})))
  await show(opts.notes ?? NOTES)
  let gone = false
  const unmount = () => (gone ? Promise.resolve() : ((gone = true), act(async () => root.unmount())))
  t.after(unmount)
  return {show, away, history, unmount}
}

const q = <T = HTMLElement>(sel: string) => document.querySelector(sel) as unknown as T
const node = (id: string) => q<HTMLElement>(`[data-testid="map-node"][data-id="${id}"]`)
const nodes = () => [...document.querySelectorAll('[data-testid="map-node"]')] as unknown as HTMLElement[]
const focused = () => {
  const on = document.activeElement as unknown as HTMLElement | null
  if (!on || on === (document.body as unknown)) return 'nothing'
  if (on.tagName === 'TEXTAREA') return 'away'
  return on.dataset.id ?? on.dataset.testid ?? on.tagName
}
const key = (el: HTMLElement, k: string) => act(async () => void el.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true}) as unknown as Event))
const winKey = (k: string) => act(async () => void window.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true})))
const focus = (el: HTMLElement) => act(async () => el.focus())
const click = (el: HTMLElement) => act(async () => el.click())
const hover = (el: HTMLElement) => act(async () => void el.dispatchEvent(new window.PointerEvent('pointerover', {bubbles: true}) as unknown as Event))
const card = () => q('[data-testid="map-card"]')?.querySelector('b')?.textContent ?? null
// Where a dot sits on screen: its place in the layout, through the map's pan and zoom.
const onScreen = (id: string) => {
  const [, x, y, k] = q('.map-svg > g').getAttribute('transform')!.match(/translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/)!.map(Number)
  const [, nx, ny] = node(id).getAttribute('transform')!.match(/translate\(([-\d.e]+) ([-\d.e]+)\)/)!.map(Number)
  return {x: nx * k + x, y: ny * k + y}
}

test('only one dot is a Tab stop, and the arrow keys carry it, so Tab goes past the map in one step', async (t) => {
  await mount(t)
  const stops = () => nodes().filter((n) => n.getAttribute('tabindex') === '0').map((n) => n.dataset.id)
  assert.equal(nodes().length, 6)
  assert.equal(stops().length, 1)
  assert.equal(focused(), stops()[0], 'with nothing else focused, the map takes focus on its Tab stop')

  const before = focused()
  await key(node(before), 'ArrowRight')
  const after = focused()
  assert.notEqual(after, before, 'the arrow moved to another dot')
  assert.deepEqual(stops(), [after], 'the Tab stop moved with it')
})

test('each dot says its title, notebook and links in its name, and the card is not read a second time', async (t) => {
  await mount(t, {from: 'a'})
  assert.equal(node('a').getAttribute('aria-label'), 'Alpha, in Harbor, linked from 2 notes, links to 2 notes')
  assert.equal(node('c').getAttribute('aria-label'), 'Gamma, in Harbor, linked from 1 note, links to 0 notes')
  assert.equal(node('f').getAttribute('aria-label'), 'Zeta, no notebook, linked from 0 notes, links to 0 notes')
  assert.equal(focused(), 'a')
  assert.equal(card(), 'Alpha')
  // A live card would make a second message for the same dot, and talk on every hover.
  assert.equal(q('[data-testid="map-card"]').getAttribute('aria-live'), null)
  assert.equal(q('[data-testid="map-card"]').getAttribute('aria-hidden'), 'true')
  assert.equal(q('.map-svg').getAttribute('aria-describedby'), 'map-keys')
  assert.match(q('#map-keys').textContent!, /arrows move · Enter opens/)
})

test('a keyboard move takes the card from a dot the pointer is resting on', async (t) => {
  await mount(t, {from: 'a'})
  await hover(node('e'))
  assert.equal(card(), 'Epsilon')
  await focus(node('b'))
  assert.equal(focused(), 'b')
  assert.equal(card(), 'Beta', 'the card follows the dot you just moved to, not the one under the resting pointer')
  await hover(node('d'))
  assert.equal(card(), 'Delta', 'moving the pointer again takes it back')
})

test('notes arriving after the map opened do not take focus from the zoom buttons', async (t) => {
  const ui = await mount(t, {notes: [], from: 'a'})
  assert.equal(nodes().length, 0)
  const zoomIn = q<HTMLButtonElement>('[data-testid="map-zoom-in"]')
  await focus(zoomIn)
  assert.equal(focused(), 'map-zoom-in')
  await ui.show(NOTES)
  assert.equal(nodes().length, 6)
  assert.equal(focused(), 'map-zoom-in', 'focus stays where you put it')
})

test('notes arriving while focus is nowhere bring focus to the open note’s dot', async (t) => {
  const ui = await mount(t, {notes: [], from: 'c'})
  assert.equal(focused(), 'nothing')
  await ui.show(NOTES)
  assert.equal(focused(), 'c')
})

test('each zoom press says the new size once; at the end the button stays focusable and says why nothing moved', async (t) => {
  await mount(t)
  const zoomIn = q<HTMLButtonElement>('[data-testid="map-zoom-in"]')
  const said = () => q('[data-testid="map-said"]')
  assert.equal(said().getAttribute('role'), 'status')
  assert.equal(said().textContent, '')
  await focus(zoomIn)
  const pct = () => q('[data-testid="map-zoom"]').textContent
  for (let i = 0; i < ZOOMS.length + 2; i++) {
    await click(zoomIn)
    assert.equal(said().textContent!.startsWith(`Zoom ${pct()}`), true, `${said().textContent} matches ${pct()}`)
  }
  assert.equal(said().textContent, `Zoom ${Math.round(ZOOMS.at(-1)! * 100)}%, as close as it goes`)
  // A disabled button drops focus to the page; aria-disabled keeps you on it.
  assert.equal(zoomIn.disabled, false)
  assert.equal(zoomIn.getAttribute('aria-disabled'), 'true')
  assert.equal(focused(), 'map-zoom-in')

  await winKey('-')
  assert.equal(said().textContent, `Zoom ${pct()}`)
  await winKey('0')
  assert.match(said().textContent!, /^Zoom \d+%, fitted to the notes$/)
})

test('two zoom presses before the map redraws say the final size once, not a stale one', async (t) => {
  await mount(t)
  const zoomIn = q<HTMLButtonElement>('[data-testid="map-zoom-in"]')
  const start = q('[data-testid="map-zoom"]').textContent
  await act(async () => (zoomIn.click(), zoomIn.click()))
  const pct = q('[data-testid="map-zoom"]').textContent
  assert.notEqual(pct, start)
  assert.equal(q('[data-testid="map-said"]').textContent, `Zoom ${pct}`)
})

test('at 390 px a focused dot is moved out from under the card at the bottom', async (t) => {
  await mount(t, {w: 390, h: 700})
  const ids = nodes().map((n) => n.dataset.id!)
  // Pan so the lowest dot sits just inside the old 48 px margin, where the phone card covers it.
  const low = ids.reduce((a, b) => (onScreen(b).y > onScreen(a).y ? b : a))
  const svg = q('.map-svg')
  const from = onScreen(low)
  const target = 700 - 100
  await act(async () => void svg.dispatchEvent(new window.PointerEvent('pointerdown', {bubbles: true, pointerId: 1, clientX: 10, clientY: 10, button: 0, pointerType: 'touch'}) as unknown as Event))
  await act(async () => void window.dispatchEvent(new window.PointerEvent('pointermove', {bubbles: true, pointerId: 1, clientX: 10 + 195 - from.x, clientY: 10 + target - from.y})))
  await act(async () => void window.dispatchEvent(new window.PointerEvent('pointerup', {bubbles: true, pointerId: 1})))
  assert.equal(Math.round(onScreen(low).y), target)

  await focus(node(low))
  assert.equal(focused(), low)
  const y = onScreen(low).y
  assert.ok(y <= 700 - 180 - 48, `the dot is above the card (y ${Math.round(y)})`)
  assert.ok(y >= 48, `and still on screen (y ${Math.round(y)})`)
})

test('a map that has closed does not answer Escape, + or 0 any more', async (t) => {
  let left = 0
  const ui = await mount(t, {onLeave: () => left++})
  await winKey('Escape')
  assert.equal(left, 1)
  await ui.unmount()
  const errors: unknown[] = []
  const was = console.error
  console.error = (...a: unknown[]) => void errors.push(a)
  try {
    await winKey('Escape')
    await winKey('+')
    await winKey('0')
  } finally {
    console.error = was
  }
  assert.equal(left, 1, 'Escape after the map closed does not leave a second time')
  assert.deepEqual(errors, [])
})

// Every dot the keys can reach from the Tab stop: focus each dot reached so far and try every key on it.
const WALK_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
async function reachable(): Promise<Set<string>> {
  const start = focused()
  const seen = new Set([start])
  const todo = [start]
  while (todo.length) {
    const id = todo.pop()!
    for (const k of WALK_KEYS) {
      await focus(node(id))
      await key(node(id), k)
      const to = focused()
      if (!seen.has(to)) (seen.add(to), todo.push(to))
    }
  }
  return seen
}

// A small seeded random number source, so a failing layout can be found again.
const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)

test('from the Tab stop the arrow keys, Home and End reach every dot (Harbor 4, Garden 3, no links)', async (t) => {
  // Harbor's notes sort first, so the Tab stop is in Harbor; n10 is Garden's lower middle dot, which no arrow used to pick.
  const notes = [...['h1', 'h2', 'h3', 'h4'].map((id) => note(id, id, 'nb1')), ...['n10', 'n11', 'n12'].map((id) => note(id, id, 'nb2'))]
  await mount(t, {notes})
  assert.equal(node('n10').getAttribute('transform'), 'translate(180 116)')
  assert.notEqual(focused(), 'n10')
  assert.deepEqual([...(await reachable())].sort(), notes.map((n) => n.id).sort())
})

test('from the Tab stop the arrow keys, Home and End reach every dot in 200 random libraries', async (t) => {
  const rand = seeded(179)
  const missed: string[] = []
  for (let i = 0; i < 200; i++) {
    const count = 1 + Math.floor(rand() * 14)
    const books = 1 + Math.floor(rand() * 3)
    const notes = Array.from({length: count}, (_, j) => note(`n${j}`, `Note ${j}`, rand() < 0.15 ? null : `nb${1 + Math.floor(rand() * books)}`))
    for (const n of notes) if (rand() < 0.3) n.links.push(notes[Math.floor(rand() * count)].id)
    const ui = await mount(t, {notes})
    const got = await reachable()
    const lost = notes.map((n) => n.id).filter((id) => !got.has(id))
    if (lost.length) missed.push(`layout ${i} (${count} notes): ${lost.join(' ')}`)
    await ui.unmount()
  }
  assert.deepEqual(missed, [])
})

test('Home and End go to the first and last dot in reading order, and the arrows stop at the ends', async (t) => {
  const notes = [...['h1', 'h2', 'h3', 'h4'].map((id) => note(id, id, 'nb1')), ...['n10', 'n11', 'n12'].map((id) => note(id, id, 'nb2'))]
  await mount(t, {notes})
  const order: string[] = []
  await key(node(focused()), 'Home')
  for (let i = 0; i < notes.length; i++) (order.push(focused()), await key(node(focused()), 'ArrowRight'))
  assert.equal(new Set(order).size, notes.length, `ArrowRight from Home visits every dot once: ${order.join(' ')}`)
  assert.equal(focused(), order.at(-1), 'ArrowRight on the last dot stays put')
  await key(node(focused()), 'Home')
  assert.equal(focused(), order[0])
  await key(node(focused()), 'ArrowLeft')
  assert.equal(focused(), order[0], 'ArrowLeft on the first dot stays put')
  await key(node(focused()), 'End')
  assert.equal(focused(), order.at(-1))
  // Reading order: the notebook nearer the top-left first, then each row left to right.
  const at = (id: string) => node(id).getAttribute('transform')!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number)
  for (let i = 1; i < order.length; i++) {
    const [px, py] = at(order[i - 1])
    const [x, y] = at(order[i])
    const sameBook = notes.find((n) => n.id === order[i])!.notebook === notes.find((n) => n.id === order[i - 1])!.notebook
    if (sameBook) assert.ok(y > py || (y === py && x > px), `${order[i - 1]} → ${order[i]} reads left to right, top to bottom`)
  }
  assert.match(q('#map-keys').textContent!, /Home and End/)
})
