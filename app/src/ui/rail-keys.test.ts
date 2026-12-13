import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Note} from '../lib/model.ts'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import type {World} from './world.ts'

const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node, Element: window.Element, IS_REACT_ACT_ENVIRONMENT: true})
// Node's own BroadcastChannel keeps the test process alive once anything the rail imports opens the replica bus.
Object.defineProperty(globalThis, 'BroadcastChannel', {value: class {onmessage = null; postMessage() {} close() {}}, configurable: true, writable: true})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {Rail} = await import('./Rail.tsx')
await unregister()
const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})

const AT = '2026-12-01T09:30:00Z'
const make = (id: string, title: string, links: string[] = [], tags: string[] = []): Note => ({id, title, notebook: null, tags, blocks: [{id: 'b1', type: 'paragraph', text: title}], links, updatedAt: AT, rev: 'r', conflicts: [], gen: 0})
const notes = [make('a', 'Harbor', ['b', 'c'], ['pier']), make('b', 'Boats', ['d']), make('c', 'Cranes'), make('d', 'Docks', ['a']), make('e', 'East pier', [], ['pier'])]
const lib = {notes, notebooks: []}
const w = {lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World
const byId = new Map(notes.map((n) => [n.id, n]))

type El = HTMLElement
const $ = (sel: string) => document.querySelector(sel) as unknown as El | null
const $$ = (sel: string) => [...document.querySelectorAll(sel)] as unknown as El[]
const heard = (el: El): string => [...el.childNodes].map((c) => (c.nodeType === 3 ? c.textContent : (c as El).getAttribute('aria-hidden') === 'true' ? '' : heard(c as El))).join('').replace(/\s+/g, ' ').trim()
const focused = () => {
  const on = document.activeElement as unknown as El | null
  if (!on || on === (document.body as unknown)) return 'nothing'
  if (on.tagName === 'INPUT') return 'away'
  return on.getAttribute('role') === 'tabpanel' ? `panel: ${on.getAttribute('aria-label')}` : on.getAttribute('aria-label') ?? heard(on)
}
const row = (testid: string, title: string) => $$(`[data-testid=${testid}]`).find((r) => r.textContent!.includes(title))!
const node = (id: string) => $(`[data-testid=graph-node][data-id="${id}"]`)!
const key = (el: El, k: string) => {
  const e = new window.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true})
  act(() => void el.dispatchEvent(e as never))
  return e.defaultPrevented
}

function mount(t: {after: (fn: () => Promise<void>) => void}) {
  const host = document.createElement('div')
  const away = document.createElement('input')
  document.body.replaceChildren(host, away)
  let root = createRoot(host as unknown as Element)
  const show = (id: string) => act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(Rail, {w, s: {}, note: byId.get(id)!, onRail: () => {}})})))
  t.after(() => act(async () => root.unmount()))
  return {
    show,
    away,
    press: (el: El) => act(() => (el.focus(), el.click())),
    remount: () => act(() => (root.unmount(), (root = createRoot(host as unknown as Element)))),
  }
}

test('the rail tabs are one Tab stop; arrows, Home and End move between them and each tab controls its panel', async (t) => {
  const v = mount(t)
  await v.show('a')
  const tabs = $$('[role=tab]')
  assert.deepEqual(tabs.map(heard), ['Connections', 'Cluster', 'Ask'])
  for (const tab of tabs) assert.equal((document.getElementById(tab.getAttribute('aria-controls')!) as unknown as El).getAttribute('role'), 'tabpanel')
  const stops = () => tabs.filter((tab) => tab.tabIndex === 0).map(heard)
  assert.deepEqual(stops(), ['Connections'])
  tabs[0].focus()
  assert.equal(key(tabs[0], 'ArrowRight'), true)
  assert.equal(focused(), 'Cluster')
  assert.deepEqual(stops(), ['Cluster'])
  const cluster = document.getElementById(tabs[1].getAttribute('aria-controls')!) as unknown as El
  assert.equal(cluster.hidden, false)
  assert.equal(cluster.getAttribute('aria-labelledby'), tabs[1].id)
  key(tabs[1], 'End')
  assert.equal(focused(), 'Ask')
  key(tabs[2], 'ArrowRight')
  assert.equal(focused(), 'Connections')
  key(tabs[0], 'ArrowLeft')
  assert.equal(focused(), 'Ask')
  key(tabs[2], 'Home')
  assert.equal(focused(), 'Connections')
  assert.equal($('[data-testid=links-panel]')!.hidden, false)
})

test('each connection list is a list named by its heading, and the heading says its count without the dot', async (t) => {
  const v = mount(t)
  await v.show('a')
  const sections = $$('section.rel')
  assert.deepEqual(sections.map((s) => heard(document.getElementById(s.getAttribute('aria-labelledby')!) as unknown as El)), ['Linked from 1', 'Links to 2', 'Shares a tag'])
  assert.deepEqual(sections.map((s) => s.querySelectorAll('ul[role=list] > li > a').length), [1, 2, 1])
})

test('a focused connection row lights its dot in the graph, as hovering it does', async (t) => {
  const v = mount(t)
  await v.show('a')
  act(() => row('links-to', 'Cranes').focus())
  assert.ok(node('c').classList.contains('on'))
  assert.ok($('[data-testid=link-graph]')!.classList.contains('hov'))
  act(() => v.away.focus())
  assert.ok(!node('c').classList.contains('on'))
})

test('following a connection by keyboard puts focus on the new note’s connections, named for that note', async (t) => {
  const v = mount(t)
  await v.show('a')
  await v.press(row('links-to', 'Boats'))
  await v.show('b')
  assert.equal(focused(), 'panel: Connections of Boats')
})

test('following a graph dot with Enter lands the same way', async (t) => {
  const v = mount(t)
  await v.show('a')
  act(() => node('d').focus())
  key(node('d'), 'Enter')
  await v.show('d')
  assert.equal(focused(), 'panel: Connections of Docks')
})

test('a note that lands after a newer press does not take focus; the newer one does', async (t) => {
  const v = mount(t)
  await v.show('a')
  await v.press(row('links-to', 'Boats'))
  await v.press(row('links-to', 'Cranes'))
  await v.show('b')
  assert.equal(focused(), 'nothing')
  await v.show('c')
  assert.equal(focused(), 'panel: Connections of Cranes')
})

test('focus stays where the user went while the note was opening', async (t) => {
  const v = mount(t)
  await v.show('a')
  await v.press(row('links-to', 'Boats'))
  act(() => v.away.focus())
  await v.show('b')
  assert.equal(focused(), 'away')
})

test('a rail that was closed while the note opened does not take focus when it comes back', async (t) => {
  const v = mount(t)
  await v.show('a')
  await v.press(row('links-to', 'Boats'))
  await v.remount()
  await v.show('b')
  assert.equal(focused(), 'nothing')
})

test('the note you follow from a hovered row does not open with its graph dimmed', async (t) => {
  const v = mount(t)
  await v.show('a')
  const boats = row('links-to', 'Boats')
  act(() => void boats.dispatchEvent(new window.MouseEvent('mouseover', {bubbles: true, relatedTarget: window.document.body}) as never))
  assert.ok($('[data-testid=link-graph]')!.classList.contains('hov'))
  await v.press(boats)
  await v.show('b')
  assert.ok(!$('[data-testid=link-graph]')!.classList.contains('hov'))
  assert.equal($$('.rel-row.hl').length, 0)
})

test('Escape hides the graph tip and keeps focus and the lit dot; the tip describes the focused dot', async (t) => {
  const v = mount(t)
  await v.show('a')
  const boats = node('b')
  act(() => boats.focus())
  const tip = $('[data-testid=graph-tip]')!
  assert.equal(boats.getAttribute('aria-describedby'), tip.id)
  assert.equal(key(boats, 'Escape'), true)
  assert.equal($('[data-testid=graph-tip]'), null)
  assert.equal(boats.getAttribute('aria-describedby'), null)
  assert.equal(focused(), 'Boats')
  assert.ok(boats.classList.contains('on'))
  assert.equal(key(boats, 'Escape'), false, 'with no tip, Escape is left for the page')
})

test('the rail, its first tab and that tab’s panel each have their own name, and each starts with what you see', async (t) => {
  const v = mount(t)
  await v.show('a')
  const rail = $('aside.rail')!
  const [first] = $$('[role=tab]')
  const panel = $('[data-testid=links-panel]')!
  const names = {rail: rail.getAttribute('aria-label'), tab: heard(first), panel: panel.getAttribute('aria-label')}
  assert.deepEqual(names, {rail: 'Connections panel', tab: 'Connections', panel: 'Connections of Harbor'})
  assert.equal(first.getAttribute('aria-label'), null, 'the tab is named by its visible text')
  assert.equal(new Set(Object.values(names)).size, 3)
  const toolbarToggle = 'Connections'
  assert.notEqual(names.rail, toolbarToggle, 'the rail is not named like the note toolbar’s Connections button')
  const inside = $$('aside.rail button').map((b) => b.getAttribute('aria-label') ?? heard(b))
  assert.ok(!inside.includes(names.rail!), 'no button in the rail shares the rail’s name')
})
