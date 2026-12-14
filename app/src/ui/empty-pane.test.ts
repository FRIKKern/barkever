import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {after, test} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {newDevice, use} from '../chaos/fake-db.ts'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Search} from '../lib/scope.ts'
import type {World} from './world.ts'

const fakeDb = new URL('../chaos/fake-db.ts', import.meta.url).href
const dbHook = registerHooks({
  resolve: (specifier, context, next) => /\/replica\/db(\.ts)?$/.test(specifier) ? {url: fakeDb, format: 'module', shortCircuit: true} : next(specifier, context),
})
const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, localStorage: win.localStorage, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

// Tabs talk in memory here; a real BroadcastChannel would keep the test process alive.
class Tab {
  static open = new Set<Tab>()
  onmessage: ((e: {data: unknown}) => void) | null = null
  name: string
  constructor(name: string) {
    this.name = name
    Tab.open.add(this)
  }
  postMessage(data: unknown) {
    for (const t of Tab.open) if (t !== this && t.name === this.name) queueMicrotask(() => t.onmessage?.({data}))
  }
  close() {
    Tab.open.delete(this)
  }
}
Object.defineProperty(globalThis, 'BroadcastChannel', {value: Tab, configurable: true, writable: true})

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const {EmptyPane} = await import('./EmptyPane.tsx')
const {useMaking} = await import('./MakeFailed.tsx')
const {attempt} = await import('./made.ts')
const {shelve} = await import('../lib/notebooks.ts')
const {firstSyncQuery, markSynced} = await import('../lib/first-sync')
const {setSingleKeys} = await import('./keys.ts')
await unregister()
dbHook.deregister()

let online = true
Object.defineProperty(win.navigator, 'onLine', {get: () => online, configurable: true})

function provide(children: ReactNode, settled = true, client = new QueryClient()) {
  if (client.getQueryData(firstSyncQuery.queryKey) === undefined) client.setQueryData(firstSyncQuery.queryKey, settled)
  return createElement(QueryClientProvider, {client, children})
}

const world = {shelf: shelve([{id: 'nb-garden', name: 'Garden', parent: null}]), trash: []} as unknown as World
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))
const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const warn = console.warn
  console.warn = () => {}
  try {
    return await run()
  } finally {
    console.warn = warn
  }
}

function mount(s: Search, shown: number, onNew: (() => void) | null) {
  document.body.innerHTML = '<input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(provide(createElement(EmptyPane, {w: world, s, shown, onNew}))))
  return root
}

test('a new account sees “No notes yet.” and a New note button that makes one note per click', async () => {
  let made = 0
  const root = mount({}, 0, () => made++)
  assert.equal(q('empty-pane')!.querySelector('p')!.textContent, 'No notes yet.')
  const button = q('empty-new')!
  assert.equal(button.tagName, 'BUTTON')
  assert.equal(button.getAttribute('aria-keyshortcuts'), 'N')
  assert.equal(button.querySelector('kbd')!.getAttribute('aria-hidden'), 'true')
  act(() => button.click())
  assert.equal(made, 1)
  act(() => root.unmount())
})

// The accessible name a browser computes from content: the text without aria-hidden parts.
const text = (n: Node): string =>
  n.nodeType === 3 ? n.textContent ?? '' : (n as Element).getAttribute?.('aria-hidden') === 'true' ? '' : [...n.childNodes].map(text).join('')

// The N hint and aria-keyshortcuts follow the sidebar's Single-key shortcuts switch (#208): off, N does nothing, so
// neither the button nor the line offers it. The button is named «New note» either way.
test('the pane’s N hint and aria-keyshortcuts show only while single-key shortcuts are on', async () => {
  try {
    for (const keys of [true, false]) {
      localStorage.setItem('barkever.single-keys', keys ? 'on' : 'off')
      let root = mount({}, 0, () => {})
      await settle()
      const button = q('empty-new')!
      assert.equal(text(button).replace(/\s+/g, ' ').trim(), 'New note')
      assert.equal(button.getAttribute('aria-keyshortcuts'), keys ? 'N' : null, `aria-keyshortcuts with single keys ${keys ? 'on' : 'off'}`)
      assert.equal(button.querySelector('kbd')?.getAttribute('aria-hidden') ?? null, keys ? 'true' : null, `N hint with single keys ${keys ? 'on' : 'off'}`)
      act(() => root.unmount())
      root = mount({}, 2, () => {})
      await settle()
      assert.equal(q('empty-pane')!.textContent, keys ? 'Pick a note, or press N for a new one.' : 'Pick a note.')
      act(() => root.unmount())
    }
  } finally {
    localStorage.clear()
    setSingleKeys(true)
  }
})

test('an empty notebook names itself; a list with notes or no notebook offers no button', () => {
  let root = mount({nb: 'nb-garden'}, 0, () => {})
  assert.equal(q('empty-pane')!.textContent!.startsWith('Nothing in Garden yet.'), true)
  assert.ok(q('empty-new'))
  act(() => root.unmount())
  root = mount({nb: 'nb-garden'}, 2, () => {})
  assert.equal(q('empty-pane')!.textContent, 'Pick a note, or press N for a new one.')
  assert.equal(q('empty-new'), null)
  act(() => root.unmount())
  root = mount({}, 0, null)
  assert.equal(q('empty-pane')!.textContent, 'No notebooks yet, so there is nowhere to put a new note.')
  assert.equal(q('empty-new'), null)
  act(() => root.unmount())
})

function mountMaking(fail: () => Promise<unknown>) {
  document.body.innerHTML = '<input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Harness() {
    const making = useMaking(() => {})
    const onNew = () => attempt(fail, making.made('note'))()
    return createElement('div', null, createElement(EmptyPane, {w: world, s: {}, shown: 0, onNew}), making.notice as ReactNode)
  }
  act(() => root.render(provide(createElement(Harness))))
  return root
}

test('after a failed New note from the pane, Dismiss puts focus back on the pane’s button, unless you moved on', async () => {
  const root = mountMaking(() => Promise.reject(new Error('blocked')))
  try {
    q('empty-new')!.focus()
    await quiet(async () => (act(() => q('empty-new')!.click()), await settle()))
    assert.ok(q('make-failed'))
    act(() => q('make-dismiss')!.click())
    assert.ok(document.activeElement === q('empty-new'), 'Dismiss puts focus back on New note')

    await quiet(async () => (act(() => q('empty-new')!.click()), await settle()))
    const search = document.getElementById('search')!
    search.focus()
    act(() => q('make-dismiss')!.click())
    assert.ok(document.activeElement === search, 'you went to the search box; Dismiss leaves you there')
  } finally {
    act(() => root.unmount())
  }
})

const line = () => q('empty-pane')!.querySelector('p')!.textContent
// Query updates reach React on a later tick; wait for the line instead of guessing how many.
async function becomes(want: string) {
  for (let i = 0; i < 20 && line() !== want; i++) await settle()
  assert.equal(line(), want)
}

function mountEarly(onNew: (() => void) | null, client?: QueryClient) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(provide(createElement(EmptyPane, {w: world, s: {}, shown: 0, onNew}), false, client)))
  return root
}

test('a new device that has not caught up yet says notes are still arriving, not that there are none', async () => {
  use(newDevice('early'))
  const root = mountEarly(null)
  try {
    await settle()
    assert.equal(q('empty-pane')!.textContent, 'Notes from Barkpark are still arriving.')
    assert.equal(q('empty-new'), null)
  } finally {
    act(() => root.unmount())
  }
})

test('a new device that is offline before its first sync says so, and changes when it comes online', async () => {
  use(newDevice('early-offline'))
  online = false
  const root = mountEarly(null)
  try {
    await settle()
    assert.equal(q('empty-pane')!.textContent, 'Notes from Barkpark will arrive when this device is online.')
    online = true
    act(() => void win.dispatchEvent(new win.Event('online')))
    assert.equal(q('empty-pane')!.textContent, 'Notes from Barkpark are still arriving.')
  } finally {
    online = true
    act(() => root.unmount())
  }
})

test('when the first sync lands, the pane switches from “arriving” to what is really empty', async () => {
  use(newDevice('lands'))
  const root = mountEarly(() => {})
  try {
    await settle()
    assert.equal(q('empty-pane')!.querySelector('p')!.textContent, 'Notes from Barkpark are still arriving.')
    assert.ok(q('empty-new'), 'a notebook is already here, so New note is offered')
    await act(() => markSynced())
    await becomes('No notes yet.')
    assert.ok(q('empty-new'))
  } finally {
    act(() => root.unmount())
  }
})

test('a pane that mounts after another tab finished the first sync reads it from the device, not stale memory', async () => {
  const device = newDevice('synced-elsewhere')
  device.stores.meta.set('synced', true)
  use(device)
  const root = mountEarly(() => {})
  try {
    await becomes('No notes yet.')
  } finally {
    act(() => root.unmount())
  }
})

test('a pane already open switches when another tab finishes the first sync, without a remount', async () => {
  const device = newDevice('other-tab')
  use(device)
  const root = mountEarly(() => {})
  try {
    await settle()
    assert.equal(line(), 'Notes from Barkpark are still arriving.')
    // The other tab writes the mark to the shared IndexedDB and tells every tab; nothing in this tab calls markSynced.
    device.stores.meta.set('synced', true)
    const other = new BroadcastChannel('barkever-first-sync')
    other.postMessage(true)
    other.close()
    await becomes('No notes yet.')
  } finally {
    act(() => root.unmount())
  }
})

test('a cursor saved a minute into the first catch-up does not settle a pane that remounts in the same tab', async () => {
  const device = newDevice('remount-mid-pull')
  use(device)
  const client = new QueryClient()
  let root = mountEarly(() => {}, client)
  try {
    await settle()
    assert.equal(line(), 'Notes from Barkpark are still arriving.')
    // What the feed writes a minute into a long first catch-up (first-sync.test.ts drives the real feed).
    device.stores.meta.set('cursor', 3)
    device.stores.meta.set('seen', [4])
    // Open a note and come back: the pane unmounts and mounts again.
    act(() => root.unmount())
    root = mountEarly(() => {}, client)
    for (let i = 0; i < 5; i++) await settle()
    assert.equal(line(), 'Notes from Barkpark are still arriving.')
  } finally {
    act(() => root.unmount())
  }
})
