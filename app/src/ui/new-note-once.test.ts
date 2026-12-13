import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import type {World} from './world.ts'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const {useCapture} = await import('./capture.ts')
const {useMaking} = await import('./MakeFailed.tsx')

const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act, useState} = await import('react')
const {createRoot} = await import('react-dom/client')
await unregister()

const warn = console.warn
console.warn = () => {}
after(() => void (console.warn = warn))

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(() => new Promise((r) => setTimeout(r, 0)))
}

type Deferred = {resolve: () => void; reject: (e: unknown) => void}
const deferred = () => {
  const d = {} as Deferred & {promise: Promise<void>}
  d.promise = new Promise<void>((resolve, reject) => Object.assign(d, {resolve, reject}))
  return d
}

const lib = {notes: [], notebooks: [], trash: []}
const world: World = {
  lib, links: indexLinks(lib), shelf: shelve([{id: 'inbox', name: 'Inbox', parent: null}]), trash: [], prefs: {shortcuts: [], recents: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

function mount(at = '/') {
  document.body.innerHTML = '<button id="new">New note</button><input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: [at]})})
  const opened: string[] = []
  router.navigate = (async (o: {search?: {n?: string}}) => void opened.push(o.search?.n ?? '')) as typeof router.navigate
  const writes: {id: string; d: ReturnType<typeof deferred>}[] = []
  const refreshes: ReturnType<typeof deferred>[] = []
  const refreshed: string[] = []
  const done: string[] = []
  const io = {
    createNote: (n: {id: string}) => {
      const d = deferred()
      writes.push({id: n.id, d})
      return d.promise
    },
    refresh: async (_qc: unknown, ids: string[]) => {
      refreshed.push(...ids)
      const d = refreshes.shift()
      if (d) await d.promise
    },
  }
  const seen: {capture?: (() => void) | null; rerender?: () => void} = {}
  function Harness() {
    const [, tick] = useState(0)
    seen.rerender = () => tick((t) => t + 1)
    const making = useMaking(() => {})
    const made = making.made('note')
    seen.capture = useCapture(world, {}, {done: (n?: number) => (done.push('made'), made.done(n)), fail: made.fail}, io)
    return making.notice as ReactNode
  }
  act(() => root.render(createElement(QueryClientProvider, {client: new QueryClient()}, createElement(RouterContextProvider, {router, children: createElement(Harness)}))))
  const press = () => {
    act(() => seen.rerender!())
    act(() => seen.capture!())
  }
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const line = () => q('make-failed')?.querySelector('.t')?.textContent ?? ''
  const heard = () => document.getElementById('heard')?.textContent ?? ''
  const unmount = () => act(() => root.unmount())
  // Where the person goes while the note is being made: the URL changes the way M or a notebook in the sidebar changes it.
  const go = (to: string) => act(() => router.history.push(to))
  return {writes, refreshes, refreshed, done, opened, press, q, line, heard, unmount, go}
}

test('(d) two fast presses of New note while the first is still being made write one note and open it once', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.press()
  assert.equal(m.writes.length, 1, 'the second press started a second note')
  m.writes[0].d.resolve()
  await settle()
  assert.deepEqual(m.opened, [m.writes[0].id])
  m.press()
  assert.equal(m.writes.length, 2, 'a press after the first note landed makes a new one')
  m.writes[1].d.resolve()
  await settle()
  m.unmount()
  await settle()
})

test('(d) a press while Try again is still writing does not start a second note', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  act(() => m.q('make-retry')!.click())
  assert.equal(m.writes.length, 2)
  m.press()
  assert.equal(m.writes.length, 2, 'New note during Try again started another note')
  m.writes[1].d.resolve()
  await settle()
  assert.deepEqual(m.opened, [m.writes[0].id])
  m.unmount()
  await settle()
})

test('a failed New note shows the one failure line and lets the next press try again', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.press()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  assert.equal(m.line(), 'Couldn’t make a new note on this device.')
  assert.equal(document.querySelectorAll('[data-testid="make-failed"]').length, 1)
  assert.equal(document.querySelectorAll('[data-testid="make-retry"]').length, 1)
  m.press()
  assert.equal(m.writes.length, 2, 'the guard stayed shut after the failure')
  m.writes[1].d.resolve()
  await settle()
  assert.deepEqual(m.opened, [m.writes[1].id])
  assert.equal(m.line(), '')
  m.unmount()
  await settle()
})

test('(a) a create whose answer is lost opens nothing and claims nothing; Try again does not write it again', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  const lost = deferred()
  m.refreshes.push(lost)
  m.press()
  m.writes[0].d.reject(new Error('the answer was lost'))
  await settle()
  assert.deepEqual(m.opened, [], 'opened a note that may not exist')
  assert.equal(m.line(), 'Couldn’t make a new note on this device.')

  act(() => m.q('make-retry')!.click())
  m.writes[1].d.resolve()
  lost.reject(new Error('read back lost'))
  await settle()
  assert.deepEqual(m.opened, [])
  assert.equal(m.line(), 'Couldn’t make a new note on this device.')
  act(() => m.q('make-retry')!.click())
  await settle()
  assert.equal(m.writes.length, 2, 'Try again wrote the note again after it landed')
  assert.deepEqual(m.opened, [m.writes[0].id])
  m.unmount()
  await settle()
})

test('(d) Try again for a failed note while a newer New note is still writing does nothing, so a third press starts nothing', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  const a = m.writes[0].id
  m.press()
  const b = m.writes[1].id
  act(() => m.q('make-retry')!.click())
  assert.equal(m.line(), 'Couldn’t make a new note on this device.', 'the notice went away, so its Try again looks broken')
  for (const w of m.writes.slice(2)) w.d.resolve()
  await settle()
  m.press()
  assert.equal(m.writes.map((w) => w.id).join(), [a, b].join(), 'a note started while the second note was still writing')
  m.writes[1].d.resolve()
  await settle()
  assert.equal(m.opened.join(), b)
  m.unmount()
  await settle()
})

test('(d) Try again pressed twice while its note is writing writes that note once', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  const a = m.writes[0].id
  act(() => m.q('make-retry')!.click())
  act(() => m.q('make-retry')!.click())
  assert.equal(m.writes.map((w) => w.id).join(), [a, a].join(), 'the second Try again wrote the note a second time')
  for (const w of m.writes.slice(1)) w.d.resolve()
  await settle()
  assert.equal(m.opened.join(), a)
  m.unmount()
  await settle()
})

test('(d) once every create has landed, Try again and New note both work again', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  m.press()
  const b = m.writes[1].id
  act(() => m.q('make-retry')!.click())
  act(() => m.q('make-retry')!.click())
  for (const w of m.writes.slice(2)) w.d.resolve()
  m.writes[1].d.reject(new Error('blocked'))
  await settle()
  assert.equal(m.line(), 'Couldn’t make a new note on this device.')
  const before = m.writes.length
  act(() => m.q('make-retry')!.click())
  assert.equal(String(m.writes.length === before + 1), 'true', 'Try again did nothing after every create had landed')
  assert.equal(m.writes.at(-1)!.id, b, 'Try again is for the note that failed last')
  m.press()
  assert.equal(String(m.writes.length === before + 1), 'true', 'New note started a note while Try again was writing')
  m.writes.at(-1)!.d.resolve()
  await settle()
  assert.equal(m.opened.at(-1), b)
  assert.equal(m.line(), '')
  m.press()
  assert.equal(String(m.writes.length === before + 2), 'true', 'New note did nothing after every create had landed')
  m.writes.at(-1)!.d.resolve()
  await settle()
  m.unmount()
  await settle()
})

test('(c) a create that lands after the view unmounted opens nothing', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.unmount()
  m.writes[0].d.resolve()
  await settle()
  assert.deepEqual(m.opened, [])
})

test('(c) a create that fails after the view unmounted says nothing', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  m.unmount()
  m.writes[0].d.reject(new Error('blocked'))
  await settle()
  assert.equal(m.heard(), '')
})

test('(e) a create that lands after you moved focus elsewhere leaves focus there and opens nothing', async () => {
  const m = mount()
  document.getElementById('new')!.focus()
  m.press()
  const search = document.getElementById('search')!
  search.focus()
  m.writes[0].d.resolve()
  await settle()
  assert.deepEqual(m.opened, [])
  assert.equal(document.activeElement === search, true)
  m.unmount()
  await settle()
})

test('(e) New note by N, then M for the map before the note lands: the note is made and said once, nothing opens, focus stays', async () => {
  const m = mount('/')
  m.press()
  m.go('/?view=map')
  m.writes[0].d.resolve()
  await settle()
  assert.equal(m.opened.join(','), '', 'landing pulled the person out of the map')
  assert.equal(m.refreshed.join(','), m.writes[0].id, 'the note was not read back into its list')
  assert.equal(m.done.join(','), 'made', 'the note was not said to be made exactly once')
  assert.equal(m.line() + m.heard(), '', 'a made note said it failed')
  assert.equal(document.activeElement === document.body, true, 'focus was moved')
  m.unmount()
  await settle()
})

for (const [scope, from, to] of [['notebook', '/?nb=inbox', '/?nb=work'], ['tag', '/?tag=x', '/?tag=y']])
test(`(e) New note by the button, then another ${scope} before the note lands: nothing opens`, async () => {
  const m = mount(from)
  const button = document.getElementById('new')!
  button.focus()
  m.press()
  button.remove()
  m.go(to)
  m.writes[0].d.resolve()
  await settle()
  assert.equal(document.activeElement === document.body, true, 'the press did not leave focus on the page body')
  assert.equal(m.opened.join(','), '', `landing pulled the person out of the ${scope} they went to`)
  assert.equal(m.done.join(','), 'made')
  m.unmount()
  await settle()
})

test('New note that lands while the person is still on the same view and scope opens it as before', async () => {
  const m = mount('/?nb=inbox&tag=x')
  document.getElementById('new')!.focus()
  m.press()
  m.writes[0].d.resolve()
  await settle()
  assert.equal(m.opened.join(','), m.writes[0].id)
  assert.equal(m.done.join(','), 'made')
  m.unmount()
  await settle()
})
