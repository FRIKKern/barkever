import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Search} from '../lib/scope.ts'
import type {World} from './world.ts'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const {EmptyPane} = await import('./EmptyPane.tsx')
const {useMaking} = await import('./MakeFailed.tsx')
const {attempt} = await import('./made.ts')
const {shelve} = await import('../lib/notebooks.ts')
await unregister()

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
  act(() => root.render(createElement(EmptyPane, {w: world, s, shown, onNew})))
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
  act(() => root.render(createElement(Harness)))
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
