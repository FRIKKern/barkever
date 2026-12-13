import {Window} from 'happy-dom'
import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {register} from 'tsx/esm/api'
import type {World} from './world.ts'

const window = new Window({url: 'https://barkever.test/'})
const {document} = window

class Media {
  matches = true
  listeners = new Set<() => void>()
  addEventListener(_: string, fn: () => void) {
    this.listeners.add(fn)
  }
  removeEventListener(_: string, fn: () => void) {
    this.listeners.delete(fn)
  }
  turn(phone: boolean) {
    this.matches = phone
    for (const fn of [...this.listeners]) fn()
  }
}
let media = new Media()

Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  HTMLButtonElement: window.HTMLButtonElement,
  Node: window.Node,
  CSS: window.CSS,
  MutationObserver: window.MutationObserver,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  matchMedia: () => media,
  BroadcastChannel: class {
    onmessage = null
    postMessage() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
})

const {newDevice, use} = await import('../chaos/fake-db.ts')
use(newDevice('dev-drawer'))
const unregister = register()
const {act, createElement, useRef} = await import('react')
const {createRoot} = await import('react-dom/client')
const {QueryClient, QueryClientProvider} = await import('@tanstack/react-query')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const {useDrawer} = await import('./drawer.ts')
const {Sidebar} = await import('./Sidebar.tsx')
const {indexLinks} = await import('../lib/links.ts')
const {shelve} = await import('../lib/notebooks.ts')
await unregister()
after(() => window.happyDOM.close())

const world = (): World => {
  const lib = {notes: [], trash: [], notebooks: []}
  return {lib, trash: [], links: indexLinks(lib), shelf: shelve([]), prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World
}

const el = (selector: string) => document.querySelector(selector) as unknown as HTMLElement
const focused = () => (document.activeElement as unknown as HTMLElement | null)?.dataset?.id ?? 'nothing'

function Drawer({modal, close}: {modal: boolean; close: () => void}) {
  const self = useRef<HTMLElement>(null)
  useDrawer(self, modal, close)
  return createElement(
    'div',
    null,
    createElement('button', {'data-id': 'outside-before'}),
    createElement(
      'aside',
      {ref: self},
      createElement('button', {className: 'drawer-close', 'data-id': 'close'}),
      createElement('button', {'data-id': 'first'}),
      createElement('button', {'data-id': 'off', disabled: true}),
      createElement('a', {href: '/x', 'data-id': 'middle'}),
      createElement('div', {hidden: true}, createElement('button', {'data-id': 'hidden'})),
      createElement('button', {'data-id': 'last'}),
    ),
    createElement('button', {'data-id': 'notice'}),
  )
}

async function mount(t: {after: (fn: () => void) => void}, modal = true) {
  media = new Media()
  document.body.innerHTML = '<div id="root"></div>'
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  const closed: number[] = []
  const close = () => closed.push(1)
  const render = (on: boolean) => act(async () => root.render(createElement(Drawer, {modal: on, close})))
  await render(modal)
  let gone = false
  const unmount = () => (gone ? undefined : ((gone = true), act(() => root.unmount())))
  t.after(unmount)
  return {closed, render, unmount}
}

const tab = (shift = false) => {
  const e = new window.KeyboardEvent('keydown', {key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true})
  ;(document.activeElement ?? document.body).dispatchEvent(e)
  return e.defaultPrevented
}

test('opening the drawer focuses its first item, not Close', async (t) => {
  await mount(t)
  assert.equal(focused(), 'first')
})

test('Tab on the last item wraps to the first, so focus never lands on a notice the scrim covers', async (t) => {
  await mount(t)
  el('[data-id="last"]').focus()
  assert.equal(tab(), true)
  assert.equal(focused(), 'close')
})

test('Shift+Tab on the first stop wraps to the last item', async (t) => {
  await mount(t)
  el('[data-id="close"]').focus()
  assert.equal(tab(true), true)
  assert.equal(focused(), 'last')
})

test('Tab between items inside is left to the browser; disabled and hidden buttons are not stops', async (t) => {
  await mount(t)
  el('[data-id="middle"]').focus()
  assert.equal(tab(), false)
  assert.equal(focused(), 'middle')
})

test('Tab while focus is outside the drawer brings it back in', async (t) => {
  await mount(t)
  el('[data-id="notice"]').focus()
  assert.equal(tab(), true)
  assert.equal(focused(), 'close')
})

test('a closed drawer leaves Tab alone', async (t) => {
  await mount(t, false)
  el('[data-id="last"]').focus()
  assert.equal(tab(), false)
  assert.equal(focused(), 'last')
})

test('turning the phone sideways past the phone width closes the drawer once, even when the change fires twice', async (t) => {
  const ui = await mount(t)
  media.turn(false)
  media.turn(false)
  assert.equal(ui.closed.length, 1)
})

test('a width change inside the phone range keeps the drawer open', async (t) => {
  const ui = await mount(t)
  media.turn(true)
  assert.equal(ui.closed.length, 0)
})

test('after the drawer closes, a width change does nothing', async (t) => {
  const ui = await mount(t)
  await ui.render(false)
  media.turn(false)
  assert.equal(ui.closed.length, 0)
})

test('after the view is gone, a width change and Tab do nothing', async (t) => {
  const ui = await mount(t)
  const before = document.createElement('button')
  document.body.appendChild(before)
  await ui.unmount()
  media.turn(false)
  assert.equal(ui.closed.length, 0)
  before.focus()
  assert.equal(tab(), false)
})

test('the real sidebar shows Close only as a drawer, and Close closes it once', async (t) => {
  media = new Media()
  document.body.innerHTML = '<div id="root"></div>'
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})
  const qc = new QueryClient({defaultOptions: {queries: {gcTime: Infinity, retry: false}}})
  t.after(async () => (await act(() => root.unmount()), qc.clear()))
  const picks: unknown[][] = []
  const draw = (modal: boolean) =>
    act(async () =>
      root.render(
        createElement(QueryClientProvider, {
          client: qc,
          children: createElement(RouterContextProvider, {
            router,
            children: createElement(Sidebar, {w: world(), s: {}, reach: 'online', localCopy: false, modal, onNew: () => {}, onToday: null, onPick: (...a: unknown[]) => picks.push(a)}),
          }),
        }),
      ),
    )
  await draw(false)
  assert.equal(el('[data-testid="drawer-close"]'), null)
  await draw(true)
  const dialog = el('aside.sidebar')
  assert.equal(dialog.getAttribute('role'), 'dialog')
  const close = el('[data-testid="drawer-close"]')
  assert.equal(close.getAttribute('aria-label'), 'Close')
  assert.equal((document.activeElement as unknown as HTMLElement).dataset.testid, 'new-note')
  await act(async () => close.click())
  assert.deepEqual(picks, [[]])
})
