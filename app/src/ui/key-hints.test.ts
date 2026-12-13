import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import {visibleNotes} from '../lib/scope.ts'
import type {World} from './world.ts'

// A key hint (N, T, M, /) is shown next to its control, but is not part of the control's name: «New note», not
// «New noteN». The Air's step selector getByRole('button', {name: 'New note', exact: true}) found nothing at e1cce04.
// The key is given to assistive tech by aria-keyshortcuts instead, only while single-key shortcuts are on.

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
const globals = {
  window: dom, document, self: dom, navigator: dom.navigator, CSS: dom.CSS, localStorage: dom.localStorage, HTMLElement: dom.HTMLElement,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  matchMedia: dom.matchMedia.bind(dom), scrollTo: dom.scrollTo.bind(dom), innerWidth: 1280,
  IS_REACT_ACT_ENVIRONMENT: true,
  // Node's own BroadcastChannel keeps the test process alive once the sidebar's imports open one (as in rail-keys).
  BroadcastChannel: class {onmessage = null; postMessage() {} addEventListener() {} removeEventListener() {} close() {}},
}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const unregister = register()
const {Sidebar} = await import('./Sidebar.tsx')
const {NoteList} = await import('./NoteList.tsx')
const {Cluster} = await import('./Cluster.tsx')
const {Palette} = await import('./Palette.tsx')
const {setSingleKeys} = await import('./keys.ts')
await unregister()

const warn = console.warn
console.warn = () => {}

const note: Note = {id: 'n1', title: 'Orchard', notebook: null, tags: [], blocks: [], links: [], updatedAt: '2026-10-01', rev: '', conflicts: [], gen: 0}
const lib = {notes: [note], notebooks: [], trash: []}
const w: World = {
  lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {recents: [], shortcuts: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

// The accessible name from content, as a browser computes it for a button, link or option: aria-label if set, else the
// text of the subtree without aria-hidden parts.
const text = (n: Node): string =>
  n.nodeType === 3 ? n.textContent ?? '' : (n as Element).getAttribute?.('aria-hidden') === 'true' ? '' : [...n.childNodes].map(text).join('')
const nameOf = (el: Element) => (el.getAttribute('aria-label') ?? text(el)).replace(/\s+/g, ' ').trim()

async function render(t: TestContext, keys: boolean, notes: Note[] = lib.notes) {
  localStorage.setItem('barkever.single-keys', keys ? 'on' : 'off')
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']}), isServer: false})
  const client = new QueryClient()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    client.clear()
    host.remove()
    localStorage.clear()
    setSingleKeys(true)
  })
  const s = {}
  const views = [
    createElement(Sidebar, {w, s, reach: 'online' as never, localCopy: false, modal: false, onNew() {}, onToday() {}, onPick() {}}),
    createElement(NoteList, {w, s, found: visibleNotes(notes, s, w.shelf), onMenu() {}, onNew: null, onOpen() {}}),
    createElement(Cluster, {w, note}),
    createElement(Palette, {w, s, canNew: true, onPick() {}, onClose() {}}),
  ]
  await act(() => root.render(createElement(QueryClientProvider, {client, children: createElement(RouterContextProvider, {router, children: views})})))
  return host as unknown as HTMLElement
}

const HINTED: [string, string, string][] = [
  ['[data-testid="new-note"]', 'New note', 'N'],
  ['[data-testid="side-today"]', 'Today', 'T'],
  ['[data-testid="side-map"]', 'Map', 'M'],
  ['[data-testid="cluster-open-map"]', 'Open the map', 'M'],
  ['input[data-testid="search"]', 'Search notes', '/'],
]

test('each hinted control’s accessible name has no hint letter; the key is in aria-keyshortcuts', async (t) => {
  const host = await render(t, true)
  for (const [sel, name, key] of HINTED) {
    const el = host.querySelector(sel)
    assert.ok(el, `${name} is not rendered`)
    assert.equal(nameOf(el), name, `${name}: the key hint is part of its name`)
    assert.equal(el.getAttribute('aria-keyshortcuts'), key, `${name}: aria-keyshortcuts`)
  }
  const kbds = [...host.querySelectorAll('kbd')]
  assert.ok(kbds.length >= 6, 'the key hints are shown')
  for (const k of kbds) assert.equal(k.getAttribute('aria-hidden'), 'true', `the key hint «${k.textContent}» is read as part of a name`)
  // Go to (⌘K): the New note and Today options show N and T, and their names do not end in the letter.
  for (const [key, letter] of [['new', 'N'], ['today', 'T']]) {
    const opt = host.querySelector(`[role="option"][data-key="${key}"]`)
    assert.ok(opt, `Go to has no ${key} option`)
    assert.ok(opt.querySelector('kbd'), `Go to's ${key} option shows no key hint`)
    assert.ok(!nameOf(opt).endsWith(letter), `Go to's ${key} option is named «${nameOf(opt)}»`)
  }
})

// Inside Go to, N, T and M type into its search field, so its options must not claim them as shortcuts. The hint stays,
// aria-hidden, and follows the single-key switch like every other hint.
test('Go to’s options show N and T as hints while single keys are on, and none claims N, T or M in aria-keyshortcuts', async (t) => {
  for (const keys of [true, false]) {
    const host = await render(t, keys)
    const opts = [...host.querySelectorAll('[role="option"]')]
    assert.ok(opts.length > 0, 'Go to has no options')
    for (const opt of opts) assert.doesNotMatch(opt.getAttribute('aria-keyshortcuts') ?? '', /(^|\s)[NTMntm](\s|$)/, `Go to's ${opt.getAttribute('data-key')} option claims a letter that types into its search`)
    for (const [key, letter] of [['new', 'N'], ['today', 'T']]) {
      const hint = host.querySelector(`[role="option"][data-key="${key}"] kbd`)
      if (keys) {
        assert.equal(hint?.textContent, letter, `Go to's ${key} option shows no ${letter} hint`)
        assert.equal(hint.getAttribute('aria-hidden'), 'true')
      } else assert.equal(hint, null, `Go to's ${key} option shows a hint for a key that is off`)
    }
  }
})

test('with single-key shortcuts off, no hint is shown and no control claims a key', async (t) => {
  const host = await render(t, false)
  for (const [sel, name] of HINTED) {
    const el = host.querySelector(sel)
    assert.ok(el, `${name} is not rendered`)
    assert.equal(nameOf(el), name)
    assert.equal(el.getAttribute('aria-keyshortcuts'), null, `${name} claims a key that does nothing`)
  }
  assert.equal(host.querySelectorAll('[role="option"][aria-keyshortcuts]').length, 0)
  assert.deepEqual([...host.querySelectorAll('kbd')].map((k) => k.textContent).filter((k) => /^[NTM/]$/.test(k ?? '')), [])
})

// An empty list says how to write a note. «Press N» only while N works; with single keys off it says what is empty,
// like the note pane's «Pick a note.» (#177).
test('the empty list mentions N only while single-key shortcuts are on', async (t) => {
  for (const [keys, line] of [[true, 'No notes here yet. Press N to write one.'], [false, 'No notes here yet.']] as const) {
    const host = await render(t, keys, [])
    assert.equal(host.querySelector('.list .empty')?.textContent, line, `single keys ${keys ? 'on' : 'off'}`)
  }
})

test.after(() => {
  console.warn = warn
  dom.happyDOM.close()
})
