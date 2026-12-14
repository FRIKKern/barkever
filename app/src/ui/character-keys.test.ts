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
const {capturesKey, plainKey, todayKey, mapKey, opensPalette, setSingleKeys, singleKeysOn, forText, GRACE_MS, QUIET_MS} = await import('./keys.ts')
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
  // Shell's routing of these keys. `hit` marks a key taken as a shortcut; a kept letter is also default-prevented.
  let hit = false
  const onKey = (e: KeyboardEvent) => {
    hit = true
    if (capturesKey(e) && seen.capture) (e.preventDefault(), did.push('new'), seen.capture())
    else if (todayKey(e) && seen.openToday) (e.preventDefault(), did.push('today'), seen.openToday())
    else if (plainKey(e, '/')) (e.preventDefault(), did.push('search'))
    else if (plainKey(e, 'm') && !e.repeat) (e.preventDefault(), did.push('map'))
    else if (mapKey(e) !== undefined) (e.preventDefault(), did.push(`zoom ${e.key}`))
    else hit = false
  }
  win.addEventListener('keydown', onKey as never)
  act(() => root.render(createElement(QueryClientProvider, {client: new QueryClient()}, createElement(RouterContextProvider, {router, children: createElement(Harness)}))))
  // Each letter goes where focus is. Capitals come without Shift, as with Caps Lock on or from an automated typist (the
  // journey that found this): Today takes T without Shift. Returns the letters the page took as shortcuts.
  const type = (text: string, init: Record<string, unknown> = {}) => {
    const taken: string[] = []
    for (const key of text) {
      hit = false
      const e = new win.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init})
      act(() => void (document.activeElement ?? document.body).dispatchEvent(e as unknown as Event))
      if (hit) taken.push(key)
    }
    return taken.join('')
  }
  // The editor of note `id` mounts and takes focus in its title, as Editor does for a new note (or `field` for Today).
  const land = async (id: string, field: 'title' | 'body' | 'locked' = 'title') => {
    document.querySelector('main.editor')?.remove()
    document.body.insertAdjacentHTML('beforeend', `<main class="editor" data-note-id="${id}"><textarea data-testid="title"></textarea><textarea data-testid="locked" readonly></textarea><textarea data-testid="body"></textarea></main>`)
    act(() => editor(field).focus())
    await settle()
  }
  const editor = (field: string) => document.querySelector<HTMLTextAreaElement>(`main.editor [data-testid="${field}"]`)!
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
    document.querySelector('main.editor')?.remove()
    await settle()
  }
  t.after(done)
  return {seen, notes, ids, days, went, did, type, focus, land, editor}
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

test('when New note fails, letters are shortcuts again once the typing stops', async (t) => {
  mock.timers.enable({apis: ['setTimeout']})
  t.after(() => mock.timers.reset())
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('t'), '')
  m.notes[0].reject(new Error('blocked'))
  await settle()
  assert.equal(m.went.length, 0)
  assert.equal(m.type('t'), '', 'T right after the failure, in the same typing burst, was taken as a shortcut')
  mock.timers.tick(QUIET_MS)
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

// The letters typed in the wait are kept and typed into the note once its editor has focus, as if typed there. Seen on
// the Air at e1cce04: Today no longer opened, but «Typed» was dropped (6 of 7 runs kept nothing). Fake clock: only the
// grace timer uses setTimeout, and these tests drive it by hand.
const clocked = (t: TestContext) => {
  mock.timers.enable({apis: ['setTimeout']})
  t.after(() => mock.timers.reset())
}

test('New note, then «Typed» before the title has focus: the title ends with «Typed»', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typed'), '')
  m.notes[0].resolve()
  await settle()
  assert.deepEqual(m.went, [m.ids[0]])
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, 'Typed', 'the letters typed before the title had focus were lost')
  assert.equal(m.days.length, 0)
})

test('N, then TTTT at once (Caps Lock): TTTT lands in the new note’s title', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('row')
  assert.equal(m.type('N'), 'N')
  assert.equal(m.type('TTTT'), '')
  m.notes[0].resolve()
  await settle()
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, 'TTTT')
  assert.deepEqual(m.did, ['new'])
})

test('the note fails to open: nothing is inserted anywhere, and the next note does not get the old letters', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typed'), '')
  m.notes[0].reject(new Error('blocked'))
  await settle()
  assert.deepEqual(m.went, [])
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, '', 'letters were typed into a note that did not open')
  assert.equal((document.getElementById('title') as HTMLInputElement).value, '')

  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('X'), '')
  m.notes[1].resolve()
  await settle()
  await m.land(m.ids[1])
  assert.equal(m.editor('title').value, 'X', 'letters from the failed note came back in the next one')
})

test('the person clicks elsewhere while the note is made: nothing is inserted, whether or not focus moved', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typ'), '')
  // A click on something that takes no focus: the note still opens, but the letters are not typed into it.
  act(() => void document.getElementById('row')!.dispatchEvent(new win.MouseEvent('mousedown', {bubbles: true}) as unknown as Event))
  assert.equal(m.type('ed'), '')
  m.notes[0].resolve()
  await settle()
  assert.deepEqual(m.went, [m.ids[0]])
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, '', 'letters were typed in after the person clicked elsewhere')

  // Focus moved to a list row: the note does not open, and nothing is typed anywhere.
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typed'), '')
  m.focus('row')
  m.notes[1].resolve()
  await settle()
  assert.ok(!m.went.includes(m.ids[1]))
  await m.land(m.ids[1])
  assert.equal(m.editor('title').value, '')
})

test('focus that lands in another note’s editor gets nothing', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typed'), '')
  m.notes[0].resolve()
  await settle()
  await m.land('note-someone-else')
  assert.equal(m.editor('title').value, '', 'letters went into a note other than the one being made')
})

test('Today: «omorrow» lands in the day note’s field that takes focus, and only if that field is editable', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('row')
  assert.equal(m.type('T'), 'T')
  assert.equal(m.type('omorrow'), '')
  m.days[0].resolve()
  await settle()
  const day = m.went[0]
  assert.match(day, /^note-day-/)
  await m.land(day, 'body')
  assert.equal(m.editor('body').value, 'omorrow')

  m.focus('row')
  assert.equal(m.type('T'), 'T')
  assert.equal(m.type('oo'), '')
  m.days[1].resolve()
  await settle()
  await m.land(day, 'locked')
  assert.equal(m.editor('locked').value, '', 'letters were typed into a read-only field')
})

test('keys with ⌘, Ctrl or Option, and keys inside an IME composition, are not kept', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  m.type('a', {altKey: true})
  m.type('b', {ctrlKey: true})
  m.type('c', {metaKey: true})
  m.type('d', {isComposing: true})
  m.type('e', {keyCode: 229})
  m.type('ok')
  m.notes[0].resolve()
  await settle()
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, 'ok')
})

test('the note opened but focus never landed: after the grace time, the kept letters are dropped', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('Typed'), '')
  m.notes[0].resolve()
  await settle()
  mock.timers.tick(GRACE_MS)
  await m.land(m.ids[0])
  assert.equal(m.editor('title').value, '')
})

// After a failed open, the person is still typing what they meant for that note. Seen on the Air at 7d22957: storage
// full, New note, «Typed» typed fast; the note failed, the next T opened Today and «yped» went into today's note. Until
// the typing stops (QUIET_MS with no key, each key starting the wait again) or focus moves, letters and map keys are
// not shortcuts and are discarded. Fake clock: the quiet wait is a setTimeout.
const full = () => Object.assign(new Error('The quota has been exceeded.'), {name: 'QuotaExceededError'})
const discarded = (key: string) => {
  const e = new win.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})
  act(() => void (document.activeElement ?? document.body).dispatchEvent(e as unknown as Event))
  return e.defaultPrevented
}

test('storage full: New note, then «Typed» fast: Today does not open, nothing is typed anywhere, and the failure shows', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  assert.equal(m.type('T'), '')
  m.notes[0].reject(full())
  await settle()
  assert.deepEqual(m.went, [])
  assert.match(document.querySelector('[data-testid="make-failed"]')?.textContent ?? '', /Couldn’t make a new note: this device is out of storage/)
  assert.equal(m.type('yped'), '', 'a letter typed after the failure, in the same burst, was taken as a shortcut')
  assert.equal(m.type('Tm/n+0'), '', 'T, M, /, N or a map key was taken as a shortcut in the same burst')
  assert.ok(discarded('x'), 'a letter in the same burst was not discarded')
  assert.deepEqual(m.did, [])
  assert.equal(m.days.length, 0, 'Today opened on the letters meant for the note that failed')
  assert.equal(m.notes.length, 1)
  assert.equal((document.getElementById('title') as HTMLInputElement).value, '')
  assert.match(document.querySelector('[data-testid="make-failed"]')?.textContent ?? '', /out of storage/, 'the failure line went away')
})

test('Today fails to open: «oday» typed after it does not open Today again or make a note', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('row')
  assert.equal(m.type('T'), 'T')
  m.days[0].reject(full())
  await settle()
  assert.equal(m.type('oday Tn'), '')
  assert.deepEqual(m.did, ['today'])
  assert.equal(m.days.length + m.notes.length, 1)
})

test('after a failed open, T opens Today again once no key has been typed for the quiet time; each key starts it again', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  m.notes[0].reject(full())
  await settle()
  mock.timers.tick(QUIET_MS - 1)
  assert.ok(forText(document.activeElement), 'the stand-down ended before the quiet time')
  mock.timers.tick(1)
  assert.ok(!forText(document.activeElement), 'no key for the quiet time, and letters are still not shortcuts')

  act(() => m.seen.capture!())
  m.notes[1].reject(full())
  await settle()
  mock.timers.tick(QUIET_MS - 1)
  assert.equal(m.type('e'), '')
  mock.timers.tick(QUIET_MS - 1)
  assert.ok(forText(document.activeElement), 'the quiet wait did not start again on a key')
  mock.timers.tick(1)
  assert.ok(!forText(document.activeElement))
  assert.equal(m.type('T'), 'T')
  assert.deepEqual(m.did, ['today'])
  assert.equal(m.days.length, 1)
})

test('after a failed open, moving focus ends the stand-down at once', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  m.notes[0].reject(full())
  await settle()
  assert.equal(m.type('x'), '')
  m.focus('row')
  assert.equal(m.type('t'), 't')
  assert.deepEqual(m.did, ['today'])
})

test('after a failed open, ⌘N / Ctrl+N still makes a note, and letters after it are kept for that note', async (t) => {
  clocked(t)
  const m = mount(t)
  m.focus('new')
  act(() => m.seen.capture!())
  m.notes[0].reject(full())
  await settle()
  assert.equal(m.type('n', mod()), 'n')
  assert.equal(m.notes.length, 2)
  assert.equal(m.type('Hi'), '')
  m.notes[1].resolve()
  await settle()
  await m.land(m.ids[1])
  assert.equal(m.editor('title').value, 'Hi')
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
