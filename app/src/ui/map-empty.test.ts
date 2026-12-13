import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Note, Notebook} from '../lib/model.ts'
import type {Shelved} from '../lib/trash.ts'

// The empty map through Shell, the way the app shows it: Shell → NotesMap (its bar) → MapEmpty (its body). Notes and
// notebooks change through the query cache, as a sync does, so 0 → N notes is the same swap the app makes.

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})

const win = new Window({url: 'http://localhost/?view=map', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
// The map measures its <svg>; happy-dom lays nothing out.
Object.defineProperty(win.Element.prototype, 'clientWidth', {configurable: true, get: () => 1200})
Object.defineProperty(win.Element.prototype, 'clientHeight', {configurable: true, get: () => 800})
let online = true
Object.defineProperty(win.navigator, 'onLine', {configurable: true, get: () => online})
// The replica is never named here, so anything that reads it waits instead of failing.
const indexedDB = {open: () => ({addEventListener() {}, removeEventListener() {}})}
// Other tabs are not part of this test, and a real channel would keep node running after the last test.
class BroadcastChannel {
  onmessage: unknown = null
  postMessage() {}
  close() {}
}
const globals = {
  window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event,
  KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent, CSS: win.CSS, ResizeObserver: win.ResizeObserver, indexedDB,
  addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win), dispatchEvent: win.dispatchEvent.bind(win), requestAnimationFrame: (f: () => void) => setTimeout(f, 0), BroadcastChannel, IS_REACT_ACT_ENVIRONMENT: true,
}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const {QueryClient, QueryClientProvider} = await import('@tanstack/react-query')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const {Shell} = await import('./Shell.tsx')
const {NotesMap} = await import('./NotesMap.tsx')
const {MapEmpty, NOTHING, DOTS, NOWHERE, AWAY} = await import('./MapEmpty.tsx')
const {indexLinks} = await import('../lib/links.ts')
const {shelve} = await import('../lib/notebooks.ts')
const {reached} = await import('../lib/online.ts')
await unregister()

const AT = '2026-12-01T09:30:00Z'
const note = (id: string, title: string, notebook: string | null): Note => ({id, title, notebook, tags: [], blocks: [], links: [], updatedAt: AT, rev: 'r', conflicts: [], gen: 0}) as unknown as Note
const INBOX: Notebook[] = [{id: 'inbox', name: 'Inbox', parent: null}] as Notebook[]
const NOTES = [note('a', 'Alpha', 'inbox'), note('b', 'Beta', 'inbox'), note('c', 'Gamma', null)]
const library = (notes: Note[], notebooks: Notebook[]): Shelved => ({notes, notebooks, trash: []})

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(() => new Promise((r) => setTimeout(r, 0)))
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const on = () => document.activeElement as HTMLElement | null
const nowhere = () => !on() || on() === (document.body as unknown)
const onDot = () => !!on()?.closest?.('[data-testid="map-node"]')
const key = (k: string, at: EventTarget = document.body) => act(async () => void at.dispatchEvent(new KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true})))
// What only the map with notes has: zoom, Fit, the zoom size, the hint about arrows and Enter, and the dots' <svg>.
const zoomParts = () => ({
  zoom: !!document.querySelector('.map-zoom'),
  zoomIn: !!document.querySelector('[aria-label="Zoom in"]'),
  zoomOut: !!document.querySelector('[aria-label="Zoom out"]'),
  fit: [...document.querySelectorAll('.map button')].some((b) => /^\s*Fit\s*$/.test(b.textContent!)),
  hint: !!document.querySelector('.map-hint'),
  svg: !!document.querySelector('.map-svg'),
})
const NONE = {zoom: false, zoomIn: false, zoomOut: false, fit: false, hint: false, svg: false}
const ALL = {zoom: true, zoomIn: true, zoomOut: true, fit: true, hint: true, svg: true}

async function shell({notes = [] as Note[], notebooks = INBOX, before = ''} = {}) {
  document.body.innerHTML = `${before}<textarea id="away"></textarea>`
  document.querySelector<HTMLElement>('[autofocus]')?.focus()
  const host = document.createElement('div')
  document.body.append(host)
  const qc = new QueryClient({defaultOptions: {queries: {gcTime: Infinity}}})
  qc.setQueryData(['library'], library(notes, notebooks))
  qc.setQueryData(['prefs'], {shortcuts: [], recents: []})
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/?view=map']})})
  await act(async () => void (await router.load()))
  const root = createRoot(host)
  await act(async () => root.render(createElement(QueryClientProvider, {client: qc}, createElement(RouterContextProvider, {router, children: createElement(Shell, {s: {view: 'map'}})}))))
  const sync = async (notes: Note[], nbs = notebooks) => {
    // A pull lands after an await, as the first sync does.
    await act(async () => void (await Promise.resolve(), qc.setQueryData(['library'], library(notes, nbs))))
    await settle()
  }
  return {sync, text: () => q('map-empty')?.textContent ?? '', away: document.getElementById('away')!, done: () => act(async () => (root.unmount(), qc.clear()))}
}

// NotesMap + MapEmpty wired as Shell wires them, with spies for New note and leave.
async function composed({before = ''} = {}) {
  document.body.innerHTML = `${before}<textarea id="away"></textarea>`
  document.querySelector<HTMLElement>('[autofocus]')?.focus()
  const host = document.createElement('div')
  document.body.append(host)
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']})})
  await act(async () => void (await router.load()))
  const root = createRoot(host)
  const calls = {made: 0, left: 0}
  const lib = (notes: Note[]) => ({lib: library(notes, INBOX), links: indexLinks(library(notes, INBOX)), shelf: shelve(INBOX)}) as never
  const show = (notes: Note[]) =>
    act(async () =>
      root.render(
        createElement(RouterContextProvider, {
          router,
          children: createElement(NotesMap, {w: lib(notes), onLeave: () => void calls.left++, onNew: () => void calls.made++, none: createElement(MapEmpty, {reach: 'online', canNew: true})}),
        }),
      ),
    )
  await show([])
  return {calls, show, away: document.getElementById('away')!, done: () => act(async () => root.unmount())}
}

test('an empty map says what is empty and how the map will look, and offers New note in its bar', async () => {
  const m = await shell()
  assert.equal(m.text().startsWith(NOTHING), true)
  assert.equal(m.text().includes(DOTS), true)
  const make = q('map-new')!
  assert.equal(make.querySelector('.map-new-t')!.textContent, 'New note')
  assert.equal(make.querySelector('kbd')!.getAttribute('aria-hidden'), 'true')
  assert.equal(make.getAttribute('aria-keyshortcuts'), 'N')
  assert.equal(document.getElementById(make.getAttribute('aria-describedby')!)?.textContent, DOTS)
  assert.equal(q('map-leave')!.querySelector('kbd')!.getAttribute('aria-hidden'), 'true')
  assert.equal(q('map-leave')!.getAttribute('aria-keyshortcuts'), 'Escape')
  await m.done()
})

test('Shell: zoom, Fit and the hint are gone with no notes and there once notes arrive', async () => {
  const m = await shell()
  assert.deepEqual(zoomParts(), NONE)
  await m.sync(NOTES)
  assert.deepEqual(zoomParts(), ALL)
  assert.equal(document.querySelectorAll('[data-testid="map-node"]').length, 3)
  assert.equal(q('map-empty'), null)
  await m.done()
})

for (const [held, id] of [['New note', 'map-new'], ['Notes', 'map-leave']] as const) {
  test(`Shell: focus on ${held} stays on that same button when notes go from 0 to some`, async () => {
    const m = await shell()
    const button = q(id)!
    await act(async () => button.focus())
    assert.equal(on() === button, true, 'focus is on the button before notes arrive')
    await m.sync(NOTES)
    assert.equal(document.querySelectorAll('[data-testid="map-node"]').length, 3, 'the notes arrived')
    assert.equal(button.isConnected, true, `${held} is still mounted`)
    assert.equal(on() === button, true, `focus stayed on ${held}`)
    assert.equal(nowhere(), false, 'focus did not fall to the page')
    assert.equal(onDot(), false, 'focus did not jump to a dot')
    await m.done()
  })
}

test('Shell: no notebook on this device: no New note, and the words are about this device, never the account', async () => {
  const sentences = (t: string) => t.split(/(?<=\.)\s*/).filter(Boolean)
  const honest = (t: string) => sentences(t).every((s) => !/no notebooks|no notes/i.test(s) || /this device/.test(s))
  // Online, before the first pull has brought anything.
  const m = await shell({notebooks: []})
  assert.equal(q('map-new'), null)
  assert.equal(m.text().includes(NOWHERE), true)
  assert.equal(/press N|New note/.test(m.text()), false)
  assert.equal(honest(m.text()), true, m.text())
  assert.equal(on() === q('map-leave'), true, 'focus from nowhere goes to Notes')
  assert.equal(q('map-empty-away'), null)

  online = false
  await act(async () => void dispatchEvent(new Event('offline')))
  assert.equal(honest(m.text()), true, m.text())
  assert.equal(q('map-empty-away')?.textContent, AWAY.offline)
  online = true
  await act(async () => void dispatchEvent(new Event('online')))

  await act(async () => reached(false))
  assert.equal(honest(m.text()), true, m.text())
  assert.equal(q('map-empty-away')?.textContent, AWAY.unreachable)
  await act(async () => reached(true))

  // The first pull brings notebooks before notes: New note shows up while the map is still empty.
  await m.sync([], INBOX)
  assert.equal(!!q('map-new'), true)
  assert.equal(m.text().includes(DOTS), true)
  await m.done()
})

test('(e) the map opened or filled after an await does not take focus you moved elsewhere', async () => {
  const typing = await shell({before: '<input id="find" autofocus />'})
  const find = document.getElementById('find')!
  assert.equal(on() === find, true, 'opening the empty map leaves focus in the field')
  await typing.sync(NOTES)
  assert.equal(on() === find, true, 'notes arriving leave focus in the field')
  await typing.done()

  const lost = await shell()
  assert.equal(on() === q('map-new'), true, 'from nowhere, the empty map puts focus on New note')
  await act(async () => lost.away.focus())
  await lost.sync([note('a', 'Alpha', 'inbox')])
  assert.equal(on() === lost.away, true, 'you moved away, so arriving notes leave you there')
  await lost.done()
})

test('(c) after the map is gone, it moves no focus and Esc and keys no longer act from it', async () => {
  const m = await composed()
  assert.equal(on() === q('map-new'), true)
  await m.done()
  assert.equal(nowhere(), true)
  await key('Escape')
  await key('+')
  assert.equal(m.calls.left, 0)
  assert.equal(nowhere(), true, 'nothing took focus after the map unmounted')
})

test('one press is one New note, one Esc is one leave, and Esc while typing stays', async () => {
  const m = await composed()
  await act(async () => q('map-new')!.click())
  assert.equal(m.calls.made, 1)
  await key('Escape', m.away)
  assert.equal(m.calls.left, 0)
  await key('Escape')
  assert.equal(m.calls.left, 1)
  await act(async () => q('map-leave')!.click())
  assert.equal(m.calls.left, 2)
  await m.done()
})
