import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import type {Day} from '../lib/today.ts'
import type {Io} from './made.ts'
import type {World} from './world.ts'

// New note and Today wired to the failure notice the way Shell wires them (useMakers), in a real React root. If
// capture.ts or today.ts went back to logging the failure and nothing else, these tests fail.

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const {useMakers} = await import('./makers.ts')

const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
await unregister()

const quota = () => Object.assign(new Error('The quota has been exceeded.'), {name: 'QuotaExceededError'})
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(() => new Promise((r) => setTimeout(r, 0)))
}
const warn = console.warn
const hush = () => void (console.warn = () => {})
after(() => void (console.warn = warn))

const lib = {notes: [], notebooks: [], trash: []}
const world: World = {
  lib, links: indexLinks(lib), shelf: shelve([{id: 'inbox', name: 'Inbox', parent: null}]), trash: [], prefs: {shortcuts: [], recents: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

type Fake = Io & {notes: string[]; days: string[]; refreshed: string[][]; clock: Date}

function fake({notes = [] as boolean[], days = [] as boolean[]} = {}): Fake {
  const io: Fake = {
    notes: [], days: [], refreshed: [], clock: new Date(2026, 11, 12, 10, 0),
    createNote: async (n) => {
      io.notes.push(n.id)
      if (notes.shift() === false) throw quota()
    },
    makeDay: async (day: Day) => {
      io.days.push(day.id)
      if (days.shift() === false) throw new Error('blocked')
    },
    refresh: async (_qc, ids) => void io.refreshed.push(ids),
    now: () => io.clock,
  }
  return io
}

function mount(io: Io, url = '/') {
  document.body.innerHTML = '<button id="new">New note</button><input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: [url]})})
  // Under Node the router runs as on a server and does not move, so the test keeps where New note and Today sent it.
  const went: {to?: unknown; search?: unknown}[] = []
  router.navigate = (async (o: {to?: unknown; search?: unknown}) => void went.push({to: o.to, search: o.search})) as typeof router.navigate
  const qc = new QueryClient()
  const seen: {capture?: (() => void) | null; openToday?: (() => void) | null} = {}
  const opened: string[] = []
  const elsewhere: string[] = []
  function Harness() {
    const m = useMakers(world, {}, {onToday: (id) => opened.push(id), elsewhere: () => elsewhere.push('search')}, io)
    seen.capture = m.capture
    seen.openToday = m.openToday
    return m.notice as ReactNode
  }
  act(() => root.render(createElement(QueryClientProvider, {client: qc}, createElement(RouterContextProvider, {router, children: createElement(Harness)}))))
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const text = () => q('make-failed')?.querySelector('.t')?.textContent
  const heard = () => document.getElementById('heard')?.textContent
  const at = () => (went.at(-1)?.search as {n?: string} | undefined)?.n
  const done = async () => {
    act(() => root.unmount())
    await settle()
  }
  // Where the person goes while the write is out: the URL changes the way M, a notebook or the search box changes it.
  const go = (to: string) => act(() => router.history.push(to))
  // Every note navigated to, in order, as one string.
  const ns = () => went.map((g) => (g.search as {n?: string} | undefined)?.n ?? '').join()
  return {seen, opened, elsewhere, went, q, text, heard, at, done, go, ns}
}

test('New note that cannot be written shows the notice; Try again writes the same note and opens it', async () => {
  hush()
  const io = fake({notes: [false, true]})
  const m = mount(io)
  document.getElementById('new')!.focus()
  act(() => m.seen.capture!())
  await settle()
  assert.equal(m.text(), 'Couldn’t make a new note: this device is out of storage. Free some space, then try again.')
  assert.equal(m.heard(), m.text())
  assert.equal(m.at(), undefined, 'nothing opened while the note is not written')

  m.q('make-retry')!.focus()
  act(() => m.q('make-retry')!.click())
  await settle()
  assert.equal(io.notes.length, 2)
  assert.equal(io.notes[1], io.notes[0], 'Try again writes the note it tried before, not a second one')
  assert.deepEqual(io.refreshed, [[io.notes[0]]])
  assert.deepEqual(m.went, [{to: '/', search: {nb: undefined, tag: undefined, n: io.notes[0]}}])
  assert.equal(m.q('make-failed'), null)
  await m.done()
})

for (const close of ['Dismiss', 'Escape'] as const) {
  test(`after Try again fails again, ${close} puts focus back where New note was pressed`, async () => {
    hush()
    const io = fake({notes: [false, false]})
    const m = mount(io)
    const before = document.getElementById('new')!
    before.focus()
    act(() => m.seen.capture!())
    await settle()
    const first = document.getElementById('heard')!.firstChild

    m.q('make-retry')!.focus()
    act(() => m.q('make-retry')!.click())
    await settle()
    assert.equal(io.notes.length, 2)
    assert.ok(m.q('make-failed'), 'the notice stays up after the second failure')
    assert.ok(document.getElementById('heard')!.firstChild !== first, 'the second failure is said again')
    assert.ok(document.activeElement === m.q('make-retry'))

    if (close === 'Dismiss') {
      m.q('make-dismiss')!.focus()
      act(() => m.q('make-dismiss')!.click())
    } else act(() => void m.q('make-retry')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})))
    assert.equal(m.q('make-failed'), null)
    assert.ok(document.activeElement === before)
    assert.deepEqual(m.elsewhere, [])
    await m.done()
  })
}

test('Today that cannot be written shows the notice; Try again after midnight opens the new day', async () => {
  hush()
  const io = fake({days: [false, true]})
  io.clock = new Date(2026, 11, 12, 23, 59)
  const m = mount(io)
  act(() => m.seen.openToday!())
  await settle()
  assert.equal(m.text(), 'Couldn’t open today’s note on this device.')
  assert.deepEqual(io.days, ['note-day-2026-12-12'])
  assert.deepEqual(m.opened, [])

  io.clock = new Date(2026, 11, 13, 0, 1)
  act(() => m.q('make-retry')!.click())
  await settle()
  assert.deepEqual(io.days, ['note-day-2026-12-12', 'note-day-2026-12-13'], 'Try again works out today again')
  assert.deepEqual(m.went, [{to: '/', search: {n: 'note-day-2026-12-13'}}])
  assert.deepEqual(m.opened, ['note-day-2026-12-13'])
  assert.equal(m.q('make-failed'), null)
  await m.done()
})

// Writes the test answers by hand: each call waits for the next answer in `answers`, true to land, false to fail.
function gated(io: Fake) {
  const answers: ((ok: boolean) => void)[] = []
  io.createNote = async (n) => {
    io.notes.push(n.id)
    if (!(await new Promise<boolean>((r) => answers.push(r)))) throw quota()
  }
  // `which` picks a write still waiting, oldest first; the default answers the oldest.
  return async (ok: boolean, which = 0) => {
    act(() => answers.splice(which, 1)[0](ok))
    await settle()
  }
}

test('Try again pressed twice while the first is still writing writes once and says the failure once', async () => {
  hush()
  const io = fake()
  const answer = gated(io)
  const m = mount(io)
  act(() => m.seen.capture!())
  await settle()
  await answer(false)
  const first = document.getElementById('heard')!.firstChild
  act(() => m.q('make-retry')!.click())
  act(() => m.q('make-retry')!.click())
  await settle()
  assert.equal(io.notes.length, 2, 'the second press while writing does nothing')
  await answer(false)
  const second = document.getElementById('heard')!.firstChild
  assert.ok(second !== first, 'the failed retry is said')
  await settle()
  assert.ok(document.getElementById('heard')!.firstChild === second, 'and said once')
  act(() => m.q('make-retry')!.click())
  await settle()
  assert.equal(io.notes.length, 3, 'once the retry has answered, Try again works again')
  await answer(true)
  assert.equal(m.q('make-failed'), null)
  await m.done()
})

// One New note at a time, Try again included: while B is writing, nothing else starts, so no failure can be newer than
// B and B's answer, when it comes, is the last word. A late landing therefore never hides a newer failure.
for (const lands of [true, false])
  test(`Try again for a failed note while a newer New note is writing does nothing; that note then ${lands ? 'lands and opens' : 'fails and Try again is for it'}`, async () => {
    hush()
    const io = fake()
    const answer = gated(io)
    const m = mount(io)
    act(() => m.seen.capture!())
    await settle()
    act(() => m.seen.capture!())
    await settle()
    assert.equal(io.notes.length === 1, true, 'a second press while the first is in flight does nothing')
    await answer(false)
    const a = io.notes[0]
    const said = m.text()
    assert.equal(said, 'Couldn’t make a new note: this device is out of storage. Free some space, then try again.')

    act(() => m.seen.capture!())
    await settle()
    const b = io.notes[1]
    assert.equal(b !== a, true, 'once the first has answered, New note makes a new note')
    act(() => m.q('make-retry')!.click())
    act(() => m.q('make-retry')!.click())
    await settle()
    assert.equal(io.notes.join(), [a, b].join(), 'Try again for the first note wrote while the new one was still writing')
    assert.equal(m.text(), said, 'Try again doing nothing leaves its notice up')
    act(() => m.seen.capture!())
    await settle()
    assert.equal(io.notes.join(), [a, b].join(), 'New note started a third note while the second was writing')

    if (lands) {
      await answer(true)
      assert.equal(m.at(), b, 'the new note opens')
      assert.equal(m.q('make-failed') === null, true, 'it began after the first failed, so it answers that New note')
      assert.equal(io.notes.join(), [a, b].join())
    } else {
      await answer(false)
      assert.equal(m.q('make-failed') !== null, true, 'the newer failure is on screen')
      assert.equal(m.at(), undefined)
      act(() => m.q('make-retry')!.click())
      act(() => m.q('make-retry')!.click())
      await settle()
      assert.equal(io.notes.join(), [a, b, b].join(), 'Try again writes the note that failed last, once')
      await answer(true)
      assert.equal(m.at(), b)
      assert.equal(m.q('make-failed') === null, true, 'its own retry landing clears it')
    }
    await m.done()
  })

// Today's writes answered by hand: each write waits until the test lands or fails it by its day.
function days(io: Fake) {
  const waiting = new Map<string, (ok: boolean) => void>()
  io.makeDay = async (day: Day) => {
    io.days.push(day.id)
    if (!(await new Promise<boolean>((r) => waiting.set(day.id, r)))) throw new Error('blocked')
  }
  return async (id: string, ok = true) => {
    act(() => waiting.get(id)!(ok))
    waiting.delete(id)
    await settle()
  }
}

const D12 = 'note-day-2026-12-12'
const D13 = 'note-day-2026-12-13'

// One Today write at a time, Try again included. Across midnight: T at 23:59 failed, T at 23:59 again is writing, and
// Try again at 00:01 does nothing, so yesterday's write can never answer after today's note opened. Ungated, Try again
// wrote today's note alongside; when today's landed and opened first, yesterday's late failure then put "Couldn't open
// today's note" over the open note.
for (const lands of [true, false])
  test(`(b) across midnight, Try again while a T from before it is writing does nothing; that T then ${lands ? 'lands and opens its day once' : 'fails and Try again opens today'}`, async () => {
    hush()
    const io = fake()
    const answer = days(io)
    io.clock = new Date(2026, 11, 12, 23, 59)
    const m = mount(io)
    act(() => m.seen.openToday!())
    await settle()
    await answer(D12, false)
    assert.equal(m.text(), 'Couldn’t open today’s note on this device.', 'the first T failed')
    act(() => m.seen.openToday!())
    await settle()
    io.clock = new Date(2026, 11, 13, 0, 1)
    act(() => m.q('make-retry')!.click())
    act(() => m.q('make-retry')!.click())
    await settle()
    assert.equal(io.days.join(), [D12, D12].join(), 'Try again at 00:01 wrote while T from 23:59 was still writing')
    assert.equal(m.text(), 'Couldn’t open today’s note on this device.', 'Try again doing nothing leaves its notice up')

    if (lands) {
      await answer(D12)
      assert.equal(m.ns(), D12, 'the T that was pressed opens its day, once')
      assert.equal(m.opened.join(), D12)
      assert.equal(m.q('make-failed') === null, true, 'it began after the failure, so it answers it')
      act(() => m.seen.openToday!())
      await settle()
      await answer(D13)
      assert.equal(m.ns(), [D12, D13].join(), 'T after it works out today afresh')
    } else {
      await answer(D12, false)
      assert.equal(m.q('make-failed') !== null, true)
      assert.equal(m.ns(), '')
      act(() => m.q('make-retry')!.click())
      await settle()
      assert.equal(io.days.join(), [D12, D12, D13].join(), 'once nothing is writing, Try again works out today again')
      await answer(D13)
      assert.equal(m.ns(), D13, 'only today opens')
      assert.equal(m.opened.join(), D13)
      assert.equal(m.q('make-failed') === null, true, 'and the notice goes, with nothing left to answer late')
    }
    await m.done()
  })

test('(b)(d) T pressed again while the first is still writing, even past midnight, starts nothing and opens once', async () => {
  const io = fake()
  const answer = days(io)
  io.clock = new Date(2026, 11, 12, 23, 59)
  const m = mount(io)
  act(() => m.seen.openToday!())
  await settle()
  io.clock = new Date(2026, 11, 13, 0, 1)
  act(() => m.seen.openToday!())
  await settle()
  assert.equal(io.days.join(), D12, 'the second T wrote nothing')
  await answer(D12)
  assert.equal(m.ns(), D12, 'one navigation')
  assert.equal(m.opened.join(), D12)
  act(() => m.seen.openToday!())
  await settle()
  assert.equal(io.days.join(), [D12, D13].join(), 'once it has landed, T works out the day afresh')
  await answer(D13)
  assert.equal(m.ns(), [D12, D13].join())
  await m.done()
})

test('(e) T, then typing in search before the day lands: the note is made and listed, nothing opens, focus stays', async () => {
  const io = fake()
  const answer = days(io)
  const m = mount(io, '/?nb=inbox')
  document.getElementById('new')!.focus()
  act(() => m.seen.openToday!())
  await settle()
  const search = document.getElementById('search') as HTMLInputElement
  search.focus()
  search.value = 'plan'
  m.go('/?nb=inbox&q=plan')
  await answer(D12)
  assert.equal(io.days.join(), D12, 'the note was made')
  assert.equal(io.refreshed.map((r) => r.join()).join('|'), D12, 'and read back into its list')
  assert.equal(m.ns(), '', 'landing navigated and would wipe the search')
  assert.equal(m.opened.join(), '', 'nothing opens')
  assert.equal(document.activeElement === search, true, 'focus stays in search')
  assert.equal(m.q('make-failed') === null, true, 'no notice for a note that was made')
  await m.done()
})

test('(e) T, then M for the map before the day lands: the note is made and listed, nothing opens, focus stays', async () => {
  const io = fake()
  const answer = days(io)
  const m = mount(io, '/?nb=inbox')
  act(() => m.seen.openToday!())
  await settle()
  m.go('/?nb=inbox&view=map')
  await answer(D12)
  assert.equal(io.days.join(), D12, 'the note was made')
  assert.equal(io.refreshed.map((r) => r.join()).join('|'), D12, 'and read back into its list')
  assert.equal(m.ns(), '', 'landing pulled the person out of the map')
  assert.equal(m.opened.join(), '', 'nothing opens')
  assert.equal(document.activeElement === document.body, true, 'focus was not touched')
  await m.done()
})

test('(e) T with the person staying put opens the day and gives it focus as before', async () => {
  const io = fake()
  const answer = days(io)
  const m = mount(io, '/?nb=inbox&tag=x')
  document.getElementById('new')!.focus()
  act(() => m.seen.openToday!())
  await settle()
  await answer(D12)
  assert.equal(m.ns(), D12)
  assert.equal(m.opened.join(), D12)
  await m.done()
})

test('Dismiss pressed with the mouse while focus is elsewhere leaves focus there', async () => {
  hush()
  const m = mount(fake({notes: [false]}))
  document.getElementById('new')!.focus()
  act(() => m.seen.capture!())
  await settle()
  const search = document.getElementById('search')!
  search.focus()
  act(() => m.q('make-dismiss')!.click())
  assert.equal(m.q('make-failed'), null)
  assert.ok(document.activeElement === search)
  await m.done()
})

test('a New note that works opens the note and shows no notice', async () => {
  const io = fake()
  const m = mount(io)
  act(() => m.seen.capture!())
  await settle()
  assert.equal(m.q('make-failed'), null)
  assert.equal(m.at(), io.notes[0])
  await m.done()
})
