import assert from 'node:assert/strict'
import {after, mock, test, type TestContext} from 'node:test'
import {Window} from 'happy-dom'
import '../chaos/hooks.ts'
import {register} from 'tsx/esm/api'

process.env.TZ = 'Europe/Oslo'
process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
class Quiet extends BroadcastChannel {
  constructor(name: string) {
    super(name)
    ;(this as unknown as {unref(): void}).unref()
  }
}
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS, localStorage: dom.localStorage, BroadcastChannel: Quiet,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  scrollTo: dom.scrollTo.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {newDevice, use} = await import('../chaos/fake-db.ts')
use(newDevice('dev-day-clock'))
const {act, createElement} = await import('react')
const {createRoot} = await import('react-dom/client')
const {QueryClient, QueryClientProvider} = await import('@tanstack/react-query')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider, useLocation} = await import('@tanstack/react-router')
const unregister = register()
const {CHECK_MS, dayClock, swapDayClock, When} = await import('./day-clock.ts')
const {dayKey} = await import('../lib/today.ts')
const {NoteList} = await import('./NoteList.tsx')
const {MapCard} = await import('./MapCard.tsx')
const {ConflictView} = await import('./ConflictView.tsx')
const {Sidebar} = await import('./Sidebar.tsx')
const {indexLinks} = await import('../lib/links.ts')
const {shelve} = await import('../lib/notebooks.ts')
const {parseSearch, visibleNotes} = await import('../lib/scope.ts')
await unregister()
after(() => dom.happyDOM.close())
type Note = import('../lib/model.ts').Note
type World = import('./world.ts').World

const at = (local: string) => new Date(`${local}+01:00`).getTime()

function fake(start: number) {
  let now = start
  let sets = 0
  let id = 0
  const timers = new Map<number, {fn: () => void; due: number}>()
  const win = new EventTarget()
  let listening = 0
  const add = win.addEventListener.bind(win)
  const remove = win.removeEventListener.bind(win)
  win.addEventListener = (type: string, fn: EventListenerOrEventListenerObject | null) => (listening++, add(type, fn))
  win.removeEventListener = (type: string, fn: EventListenerOrEventListenerObject | null) => (listening--, remove(type, fn))
  const doc = Object.assign(new EventTarget(), {visibilityState: 'visible'})
  const env = {
    now: () => now,
    set(fn: () => void, ms: number) {
      sets++
      timers.set(++id, {fn, due: now + ms})
      return id
    },
    clear: (t: unknown) => void timers.delete(t as number),
    win,
    doc,
  }
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0]
      if (!next || next[1].due > end) break
      timers.delete(next[0])
      now = next[1].due
      next[1].fn()
    }
    now = end
  }
  return {
    env,
    advance,
    sleep: (ms: number) => void (now += ms),
    sets: () => sets,
    pending: () => [...timers.values()],
    listening: () => listening,
    focus: () => win.dispatchEvent(new Event('focus')),
    show: (state: 'visible' | 'hidden') => ((doc.visibilityState = state), doc.dispatchEvent(new Event('visibilitychange'))),
  }
}

test('the day turns over within a moment of local midnight, and only then', () => {
  const f = fake(at('2026-12-11T23:59:30'))
  const clock = dayClock(f.env)
  let heard = 0
  clock.subscribe(() => heard++)
  assert.equal(dayKey(clock.get()), '2026-12-11')
  assert.equal(clock.get(), clock.get(), 'one day is one snapshot, so React renders once')
  assert.ok(f.pending()[0].due - at('2026-12-11T23:59:30') <= 31_000, 'the first check is aimed at midnight')
  f.advance(29_000)
  assert.equal(heard, 0)
  f.advance(2_000)
  assert.equal(dayKey(clock.get()), '2026-12-12')
  assert.equal(heard, 1)
  f.advance(10 * CHECK_MS)
  assert.equal(heard, 1, 'the rest of the day is quiet')
})

test('a clock or time zone change is noticed within a minute even far from midnight', () => {
  const f = fake(at('2026-12-12T12:00:00'))
  const clock = dayClock(f.env)
  let heard = 0
  clock.subscribe(() => heard++)
  assert.equal(f.pending()[0].due - at('2026-12-12T12:00:00'), CHECK_MS)
  f.sleep(13 * 3600_000)
  f.advance(CHECK_MS)
  assert.equal(dayKey(clock.get()), '2026-12-13')
  assert.equal(heard, 1)
})

test('after the Mac sleeps past midnight, coming back to the window shows the new day at once', () => {
  const f = fake(at('2026-12-11T22:00:00'))
  const clock = dayClock(f.env)
  let heard = 0
  clock.subscribe(() => heard++)
  f.sleep(10 * 3600_000)
  f.show('hidden')
  assert.equal(heard, 0, 'a hidden window waits')
  f.show('visible')
  assert.equal(dayKey(clock.get()), '2026-12-12')
  assert.equal(heard, 1)
  f.focus()
  assert.equal(heard, 1)
})

test('(d) every row shares one timer, and each hears a new day once even when the timer and focus both see it', () => {
  const f = fake(at('2026-12-11T23:59:59'))
  const clock = dayClock(f.env)
  const heard = Array.from({length: 100}, () => 0)
  heard.forEach((_, i) => clock.subscribe(() => heard[i]++))
  assert.equal(f.pending().length, 1)
  assert.equal(f.sets(), 1)
  f.sleep(2_000)
  f.focus()
  f.advance(CHECK_MS)
  assert.deepEqual(new Set(heard), new Set([1]))
  assert.equal(f.pending().length, 1)
})

test('(b) a late callback from a replaced timer neither drops the newer timer nor starts a second one', () => {
  const f = fake(at('2026-12-11T23:59:00'))
  const clock = dayClock(f.env)
  let heard = 0
  clock.subscribe(() => heard++)
  const stale = f.pending()[0].fn
  f.sleep(90_000)
  f.focus()
  assert.equal(heard, 1)
  const sets = f.sets()
  stale()
  assert.equal(f.sets(), sets, 'the stale callback starts no timer')
  assert.equal(f.pending().length, 1, 'the newer timer is still the one that runs')
  assert.equal(heard, 1)
  f.sleep(24 * 3600_000)
  f.advance(CHECK_MS)
  assert.equal(heard, 2)
  assert.equal(dayKey(clock.get()), '2026-12-13')
})

test('(c) once the last view is gone the clock holds no timer, ignores focus and calls nobody', () => {
  const f = fake(at('2026-12-11T23:59:00'))
  const clock = dayClock(f.env)
  let heard = 0
  const stop = clock.subscribe(() => heard++)
  const stale = f.pending()[0].fn
  assert.equal(f.listening(), 1)
  stop()
  stop()
  assert.equal(f.pending().length, 0)
  assert.equal(f.listening(), 0)
  f.sleep(120_000)
  stale()
  f.focus()
  f.show('visible')
  assert.equal(heard, 0)
  assert.equal(f.pending().length, 0)
  let later = 0
  clock.subscribe(() => later++)
  assert.equal(dayKey(clock.get()), '2026-12-12', 'a new view starts on the real day')
  assert.equal(later, 0)
})


const note = (title: string, updatedAt: string): Note => ({
  id: title, title, notebook: null, tags: [], blocks: [], links: [], updatedAt, rev: '', conflicts: [], gen: 0,
})

function world(notes: Note[]): World {
  const lib = {notes, notebooks: [], trash: []}
  return {
    lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {recents: [], shortcuts: []},
    tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
  }
}

async function mount(t: TestContext, start: number, view: (w: World) => ReturnType<typeof createElement>, w: World) {
  mock.timers.enable({apis: ['Date'], now: start})
  const f = fake(start)
  f.env.now = () => Date.now()
  const restore = swapDayClock(dayClock(f.env))
  const router = createRouter({routeTree: createRootRoute({validateSearch: parseSearch}), history: createMemoryHistory({initialEntries: ['/']}), isServer: false})
  const client = new QueryClient()
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    client.clear()
    restore()
    mock.timers.reset()
  })
  await act(() => root.render(createElement(QueryClientProvider, {client, children: createElement(RouterContextProvider, {router, children: view(w)})})))
  const turn = (to: number) =>
    act(() => {
      mock.timers.setTime(to)
      f.advance(to - f.env.now() + CHECK_MS)
    })
  return {f, turn, root}
}

const edited = new Date(at('2026-12-11T23:40:00')).toISOString()

test('note rows say Yesterday after midnight without a reload, and the focused row keeps focus', async (t) => {
  function Notes({w}: {w: World}) {
    const s = parseSearch(useLocation().search)
    return createElement(NoteList, {w, s, found: visibleNotes(w.lib.notes, s, w.shelf), onMenu() {}, onNew: null, onOpen() {}})
  }
  const {turn} = await mount(t, at('2026-12-11T23:59:00'), (w) => createElement(Notes, {w}), world([note('Orchard', edited)]))
  const date = () => document.querySelector('[data-note-id="Orchard"] .row-date')?.textContent
  assert.equal(date(), '23:40')
  const row = document.querySelector('[data-note-id="Orchard"]') as unknown as HTMLElement
  await act(() => row.focus())
  await turn(at('2026-12-12T00:00:30'))
  assert.equal(date(), 'Yesterday')
  assert.ok((document.activeElement as unknown) === row, '(e) the turn of the day moves no focus')
})

test('the map card and every When label turn over with the day', async (t) => {
  const w = world([note('Orchard', edited)])
  const {turn} = await mount(t, at('2026-12-11T23:59:00'), (w) =>
    createElement('div', null, createElement(MapCard, {w, note: w.lib.notes[0]}), createElement('span', {id: 'trash'}, 'In Trash since ', createElement(When, {at: edited}))), w)
  const card = () => document.querySelector('[data-testid="map-card"] .nbline')?.textContent
  assert.equal(card(), 'No notebook · 23:40')
  assert.equal(document.getElementById('trash')?.textContent, 'In Trash since 23:40')
  await turn(at('2026-12-12T00:00:30'))
  assert.equal(card(), 'No notebook · Yesterday')
  assert.equal(document.getElementById('trash')?.textContent, 'In Trash since Yesterday')
  await turn(at('2026-12-18T00:00:30'))
  assert.equal(card(), 'No notebook · 11 Dec')
})

test('(c) an unmounted view is not rendered again when the day turns over', async (t) => {
  let renders = 0
  function Counted() {
    renders++
    return createElement(When, {at: edited})
  }
  const {turn, root} = await mount(t, at('2026-12-11T23:59:00'), () => createElement(Counted), world([]))
  const before = renders
  await act(() => root.render(createElement('p')))
  await turn(at('2026-12-12T00:00:30'))
  assert.equal(renders, before)
})

test('kept versions name the other version’s time as Yesterday after midnight', async (t) => {
  const c = {_key: 'k1', by: 'someone-else', at: edited, title: 'Theirs', body: {blocks: [{id: 'b1', type: 'paragraph' as const, text: 'Theirs.'}]}, clash: ['title']}
  const n = {...note('Mine', edited), conflicts: [c]} as Note
  const {turn} = await mount(t, at('2026-12-11T23:59:00'), (w) => createElement(ConflictView, {note: n, w, s: {}, onKeep() {}, onGone() {}}), world([]))
  const other = () => document.querySelector('[data-testid=conflict-other]')?.textContent ?? ''
  assert.match(other(), /Other version · 23:40/)
  await turn(at('2026-12-12T00:00:30'))
  assert.match(other(), /Other version · Yesterday/)
})

test('the sidebar marks Today on today’s note only while it is today', async (t) => {
  const props = (w: World) => ({w, s: {n: 'note-day-2026-12-11'}, reach: 'online' as const, localCopy: false, modal: false, onNew: null, onToday() {}, onPick() {}})
  const {turn} = await mount(t, at('2026-12-11T23:59:00'), (w) => createElement(Sidebar, props(w)), world([]))
  const on = () => document.querySelector('[data-testid=side-today]')?.classList.contains('on')
  assert.equal(on(), true)
  await turn(at('2026-12-12T00:00:30'))
  assert.equal(on(), false, 'yesterday’s note is no longer Today')
})
