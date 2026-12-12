import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Reach} from '../lib/online.ts'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})

const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win), IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const {MapEmpty, NOTHING, DOTS, NOWHERE, AWAY} = await import('./MapEmpty.tsx')
await unregister()

type Opts = {reach?: Reach; canNew?: boolean; before?: string}

function mount({reach = 'online', canNew = true, before = ''}: Opts = {}) {
  document.body.innerHTML = before
  document.querySelector<HTMLElement>('[autofocus]')?.focus()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const calls = {made: 0, left: 0}
  const onNew = canNew ? () => void calls.made++ : null
  const onLeave = () => void calls.left++
  act(() => root.render(createElement(MapEmpty, {reach, onNew, onLeave})))
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const key = (key: string, at: EventTarget = document.body) => act(() => void at.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})))
  return {root, calls, q, key, text: () => q('map-empty')!.textContent!}
}

test('an empty map says what is empty and how the map will look, and offers New note there', () => {
  const m = mount()
  assert.ok(m.text().startsWith(NOTHING))
  assert.ok(m.text().includes(DOTS))
  const make = m.q('map-new')!
  assert.equal(make.textContent!.replace(/N$/, '').trim(), 'New note')
  assert.equal(make.querySelector('kbd')!.getAttribute('aria-hidden'), 'true')
  assert.equal(make.getAttribute('aria-keyshortcuts'), 'N')
  assert.equal(document.getElementById(make.getAttribute('aria-describedby')!)!.textContent, DOTS)
  act(() => m.root.unmount())
})

test('an empty map has no zoom, no Fit and no hint about dots that are not there', () => {
  const m = mount()
  const map = m.q('map')!
  for (const gone of ['map-zoom', 'map-fit', 'map-zoom-in', 'map-zoom-out']) assert.equal(!!m.q(gone), false, gone)
  for (const gone of ['.map-zoom', '.map-hint', '.map-svg']) assert.equal(!!map.querySelector(gone), false, gone)
  assert.ok(!/Fit|Zoom|arrows|Enter opens/.test(map.textContent!))
  act(() => m.root.unmount())
})

test('with no notebook it does not promise N or New note, and says why', () => {
  const m = mount({canNew: false})
  assert.equal(!!m.q('map-new'), false)
  assert.ok(m.text().includes(NOWHERE))
  assert.ok(!/press N|New note/.test(m.text()))
  assert.ok(document.activeElement === m.q('map-leave'), 'focus')
  act(() => m.root.unmount())
})

test('the empty map never claims the account has no notes, online or not', () => {
  for (const reach of ['online', 'offline', 'unreachable'] as const) {
    const m = mount({reach})
    assert.ok(!/No notes/i.test(m.text()), reach)
    assert.equal(m.q('map-empty-away')?.textContent ?? null, AWAY[reach], reach)
    act(() => m.root.unmount())
  }
})

test('opening the empty map puts focus on New note only when focus was nowhere', () => {
  const lost = mount()
  assert.ok(document.activeElement === lost.q('map-new'), 'focus')
  act(() => lost.root.unmount())

  const typing = mount({before: '<input id="find" autofocus />'})
  assert.ok(document.activeElement === document.getElementById('find'), 'focus')
  act(() => typing.root.unmount())
})

test('one press is one New note, one Esc is one leave, and Esc while typing stays', () => {
  const m = mount({before: '<input id="find" />'})
  act(() => m.q('map-new')!.click())
  assert.equal(m.calls.made, 1)
  m.key('Escape', document.getElementById('find')!)
  assert.equal(m.calls.left, 0)
  m.key('Escape')
  assert.equal(m.calls.left, 1)
  act(() => m.q('map-leave')!.click())
  assert.equal(m.calls.left, 2)
  act(() => m.root.unmount())
})

test('after the empty map is gone, Esc no longer leaves from it', () => {
  const m = mount()
  act(() => m.root.unmount())
  m.key('Escape')
  assert.equal(m.calls.left, 0)
})
