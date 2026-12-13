import assert from 'node:assert/strict'
import {after, mock, test, type TestContext} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import type {Io} from './made.ts'
import type {World} from './world.ts'

// Single-letter shortcuts (T for Today, M for the map, / for search, N for a new note) are text, not shortcuts, while
// focus is on its way into a note New note or Today is making (WCAG 2.1.4). Seen on a signed build: «Typed…» typed
// right after New note, before the editor had focus, opened Today on the T and the words went into the daily note.
// The keys are routed the way Shell routes them, with the same predicates from keys.ts, and New note and Today are the
// real hooks (useMakers) with writes the test answers when it wants.

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const {useMakers} = await import('./makers.ts')
const {capturesKey, plainKey, todayKey, mapKey, opensPalette, setSingleKeys, singleKeysOn, GRACE_MS} = await import('./keys.ts')
const {useSingleKeys} = await import('./local-prefs.ts')

const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, localStorage: win.localStorage, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
await unregister()

const warn = console.warn
console.warn = () => {}
after(() => void (console.warn = warn))

// setImmediate, not setTimeout, so a test can put setTimeout on a fake clock and still let promises and React settle.
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(() => new Promise((r) => setImmediate(r)))
}

type Deferred = {resolve: () => void; reject: (e: unknown) => void; promise: Promise<void>}
const deferred = () => {
  const d = {} as Deferred
  d.promise = new Promise<void>((resolve, reject) => Object.assign(d, {resolve, reject}))
  return d
}

const lib = {notes: [], notebooks: [], trash: []}
const world: World = {
  lib, links: indexLinks(lib), shelf: shelve([{id: 'inbox', name: 'Inbox', parent: null}]), trash: [], prefs: {shortcuts: [], recents: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

function mount(t: TestContext) {
  document.body.innerHTML = '<button id="new">New note</button><button id="row">A note in the list</button><input id="title" aria-label="Title" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']})})
  const went: string[] = []
  router.navigate = (async (o: {search?: {n?: string}}) => void went.push(o.search?.n ?? '')) as typeof router.navigate
  const notes: Deferred[] = []
  const ids: string[] = []
  const days: Deferred[] = []
  const io: Io = {
    createNote: (n) => {
      ids.push(n.id)
      const d = deferred()
      notes.push(d)
      return d.promise
    },
    makeDay: () => {
      const d = deferred()
      days.push(d)
      return d.promise
    },
    refresh: async () => {},
    now: () => new Date(2026, 11, 13, 9, 0),
  }
  const did: string[] = []
  const seen: {capture?: (() => void) | null; openToday?: (() => void) | null} = {}
  function Harness() {
    const m = useMakers(world, {}, {onToday: () => {}, elsewhere: () => {}}, io)
    seen.capture = m.capture
    seen.openToday = m.openToday
    return m.notice as ReactNode
  }
  // Shell's routing of these keys.
  const onKey = (e: KeyboardEvent) => {
    if (capturesKey(e) && seen.capture) (e.preventDefault(), did.push('new'), seen.capture())
    else if (todayKey(e) && seen.openToday) (e.preventDefault(), did.push('today'), seen.openToday())
    else if (plainKey(e, '/')) (e.preventDefault(), did.push('search'))
    else if (plainKey(e, 'm') && !e.repeat) (e.preventDefault(), did.push('map'))
    else if (mapKey(e) !== undefined) (e.preventDefault(), did.push(`zoom ${e.key}`))
  }
  win.addEventListener('keydown', onKey as never)
  act(() => root.render(createElement(QueryClientProvider, {client: new QueryClient()}, createElement(RouterContextProvider, {router, children: createElement(Harness)}))))
  // Each letter goes where focus is. Capitals come without Shift, as with Caps Lock on or from an automated typist (the
  // journey that found this): Today takes T without Shift. Returns the letters the page took as shortcuts.
  const type = (text: string) => {
    const taken: string[] = []
    for (const key of text) {
      const e = new win.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})
      act(() => void (document.activeElement ?? document.body).dispatchEvent(e as unknown as Event))
      if (e.defaultPrevented) taken.push(key)
    }
    return taken.join('')
  }
  const focus = (id: string) => act(() => document.getElementById(id)!.focus())
  // Focus moving ends any wait a test left open, so the next test starts clean.
  let ended = false
  const done = async () => {
    if (ended) return
    ended = true
    focus('new')
    focus('title')
    win.removeEventListener('keydown', onKey as never)
    act(() => root.unmount())
    await settle()
  }
  t.after(done)
  return {seen, notes, ids, days, went, did, type, focus}
}

test('«Typed» right after New note, before the editor has focus, stays text: T does not open Today', async (t) => {
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.notes.length, 1)

  assert.equal(m.type('Typed'), '', 'a letter was taken as a shortcut while the new note was on its way')
  assert.equal(m.type('tm/n'), '', 'plain t, m, / or n was taken as a shortcut while the new note was on its way')
  assert.deepEqual(m.did, [])
  assert.equal(m.days.length, 0, 'T opened Today over the note being made')

  m.notes[0].resolve()
  await settle()
  assert.equal(m.went.length, 1, 'the new note opened')
  m.focus('title')
  assert.equal(m.type('Typed'), '', 'letters in the title are text')

  m.focus('row')
  assert.equal(m.type('t'), 't', 'once focus has landed, T outside a text field is Today again')
  assert.deepEqual(m.did, ['today'])
})

test('when New note fails, letters are shortcuts again at once', async (t) => {
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('t'), '')
  m.notes[0].reject(new Error('blocked'))
  await settle()
  assert.equal(m.went.length, 0)
  assert.equal(m.type('t'), 't')
  assert.deepEqual(m.did, ['today'])
})

test('moving focus while the note is made ends the wait: the note stays closed and T is Today', async (t) => {
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  m.focus('row')
  assert.equal(m.type('t'), 't')
  m.notes[0].resolve()
  m.days[0]?.resolve()
  await settle()
  assert.ok(!m.went.includes(m.ids[0]), 'the note opened after the person moved on')
})

test('if the note opened but its editor never took focus, letters are shortcuts again after the grace time', async (t) => {
  mock.timers.enable({apis: ['setTimeout']})
  try {
    const m = mount(t)
    m.focus('new')
    act(() => m.seen.capture!())
    m.notes[0].resolve()
    await settle()
    assert.equal(m.went.length, 1)
    assert.equal(m.type('t'), '', 'T right after the note opened, before focus landed')
    mock.timers.tick(GRACE_MS - 1)
    assert.equal(m.type('t'), '')
    mock.timers.tick(1)
    assert.equal(m.type('t'), 't')
    assert.deepEqual(m.did, ['today'])
    } finally {
    mock.timers.reset()
  }
})

test('T opens Today; «omorrow» typed before today’s note has focus does not open the map or make a note', async (t) => {
  const m = mount(t)
  m.focus('row')
  assert.equal(m.type('T'), 'T')
  assert.equal(m.days.length, 1)
  assert.equal(m.type('omorrow n/'), '')
  assert.deepEqual(m.did, ['today'])
  assert.equal(m.notes.length, 0)
  m.days[0].resolve()
  await settle()
  m.focus('title')
  m.focus('row')
  assert.equal(m.type('m'), 'm')
  assert.deepEqual(m.did, ['today', 'map'])
})

// Single-key shortcuts can be turned off (WCAG 2.1.4 (a)). Off, no plain letter or map key does anything; ⌘ and Ctrl
// shortcuts stay. The switch is kept on this device, like the AI switch.
const LETTERS = 'TtMm/Nn'
const MAP_KEYS = '+=-0'
const mod = () => (/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? {metaKey: true} : {ctrlKey: true})

function Switch({seen}: {seen: {toggle?: () => void}}) {
  seen.toggle = useSingleKeys()[1]
  return null
}

function mountSwitch(t: TestContext) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const seen: {toggle?: () => void} = {}
  act(() => root.render(createElement(Switch, {seen})))
  t.after(() => act(() => root.unmount()))
  return seen
}

const fresh = (t: TestContext) => {
  localStorage.clear()
  setSingleKeys(true)
  t.after(() => (localStorage.clear(), setSingleKeys(true)))
}

test('single-key shortcuts off: each letter and each map key does nothing', async (t) => {
  fresh(t)
  const m = mount(t)
  const sw = mountSwitch(t)
  act(() => sw.toggle!())
  assert.equal(singleKeysOn(), false)
  m.focus('row')
  for (const key of LETTERS + MAP_KEYS) assert.equal(m.type(key), '', `${key} was taken as a shortcut with single-key shortcuts off`)
  assert.deepEqual(m.did, [])
  assert.equal(m.days.length + m.notes.length, 0)
})

test('single-key shortcuts off: ⌘ or Ctrl shortcuts still work', (t) => {
  fresh(t)
  setSingleKeys(false)
  const key = (k: string) => new win.KeyboardEvent('keydown', {key: k, ...mod()}) as unknown as KeyboardEvent
  assert.ok(capturesKey(key('n')), '⌘N / Ctrl+N stopped making a note')
  assert.ok(opensPalette(key('k')), '⌘K / Ctrl+K stopped opening Go to')
})

test('single-key shortcuts on, the default: letters and map keys work as before', async (t) => {
  fresh(t)
  const m = mount(t)
  mountSwitch(t)
  assert.equal(singleKeysOn(), true)
  m.focus('row')
  assert.equal(m.type('/m') + m.type(MAP_KEYS), '/m' + MAP_KEYS)
  assert.equal(m.type('t'), 't')
  m.days[0].resolve()
  await settle()
  m.focus('title')
  m.focus('row')
  assert.equal(m.type('n'), 'n')
  assert.deepEqual(m.did, ['search', 'map', 'zoom +', 'zoom =', 'zoom -', 'zoom 0', 'today', 'new'])
})

test('single-key shortcuts off stays off after a reload, and on again after a reload', (t) => {
  fresh(t)
  const first = mountSwitch(t)
  act(() => first.toggle!())
  setSingleKeys(true)
  mountSwitch(t)
  assert.equal(singleKeysOn(), false, 'off was not kept')
  act(() => first.toggle!())
  setSingleKeys(false)
  mountSwitch(t)
  assert.equal(singleKeysOn(), true, 'on again was not kept')
})
