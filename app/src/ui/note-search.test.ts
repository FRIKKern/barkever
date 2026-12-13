import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement, useState} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {Window, type HTMLButtonElement, type HTMLInputElement} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import {parseSearch, visibleNotes, type Search} from '../lib/scope.ts'
import type {World} from './world.ts'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  scrollTo: dom.scrollTo.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider, useLocation} = await import('@tanstack/react-router')
const unregister = register()
const {NoteList} = await import('./NoteList.tsx')
await unregister()

const note = (title: string): Note => ({
  id: title, title, notebook: null, tags: [], blocks: [], links: [], updatedAt: '2026-10-01', rev: '', conflicts: [], gen: 0,
})
const lib = {notes: ['Orchard', 'Harbor'].map(note), notebooks: [], trash: []}
const w: World = {
  lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {recents: [], shortcuts: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

async function openSearch(t: TestContext) {
  function Notes() {
    const s = parseSearch(useLocation().search)
    return createElement(NoteList, {w, s, found: visibleNotes(w.lib.notes, s, w.shelf), onMenu() {}, onNew: null, onOpen() {}})
  }
  const router = createRouter({
    routeTree: createRootRoute({validateSearch: parseSearch}),
    history: createMemoryHistory({initialEntries: ['/?q=Orchard']}),
    isServer: false,
  })
  const client = new QueryClient()
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    client.clear()
  })
  await act(() => root.render(createElement(QueryClientProvider, {
    client, children: createElement(RouterContextProvider, {router, children: createElement(Notes)}),
  })))
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search notes"]')!
  assert.equal(input.value, 'Orchard')
  return {input, router}
}

test('Escape and Clear search both restore the full list with focus in the search field', async (t) => {
  const {input, router} = await openSearch(t)
  const clear = () => document.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')
  const rows = () => [...document.querySelectorAll('[role="option"]')].map((row) => row.getAttribute('data-note-id')).sort()
  assert.deepEqual(rows(), ['Orchard'])
  input.focus()
  const composing = new dom.KeyboardEvent('keydown', {key: 'Escape', isComposing: true, bubbles: true, cancelable: true})
  await act(() => void input.dispatchEvent(composing))
  assert.equal(input.value, 'Orchard')
  assert.ok(!composing.defaultPrevented)

  const escape = new dom.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
  await act(() => void input.dispatchEvent(escape))
  assert.ok(document.activeElement === input, 'Escape keeps focus in the search field')
  assert.ok(escape.defaultPrevented)
  assert.equal(input.value, '')
  assert.equal(router.state.location.search.q, undefined)
  assert.deepEqual(rows(), ['Harbor', 'Orchard'])
  assert.ok(!clear())

  await act(() => void router.navigate({to: '/', search: {q: 'Harbor'}}))
  const button = clear()
  assert.ok(button)
  button.focus()
  await act(() => button.click())
  assert.ok(document.activeElement === input, 'the clear button returns focus to the search field')
  assert.equal(input.value, '')
  assert.equal(router.state.location.search.q, undefined)
  assert.deepEqual(rows(), ['Harbor', 'Orchard'])
})

test('live regions report each settled result once without stale messages', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {router} = await openSearch(t)
  // Only the search pair: the list also keeps its import and export regions mounted (import-lines.test.ts covers those).
  const regions = () => [...document.querySelectorAll('.search-status')]
  const statuses = regions()
  const messages = () => statuses.map((status) => status.textContent).filter(Boolean)
  assert.equal(statuses.length, 2)
  assert.ok(statuses.every((status) => status.getAttribute('aria-atomic') === 'true'))
  const search = (q: string) => act(() => void router.navigate({to: '/', search: {q}}))
  await act(() => t.mock.timers.tick(200))
  await search('Harbor')
  await act(() => t.mock.timers.tick(150))
  assert.deepEqual(messages(), [])
  await act(() => t.mock.timers.tick(500))
  assert.deepEqual(messages(), ['1 note matches “Harbor”.'])

  await search('zzzx')
  await act(() => t.mock.timers.tick(500))
  assert.ok(regions().every((region, i) => region === statuses[i]), 'both live regions stay mounted')
  assert.deepEqual(messages(), ['Nothing matches “zzzx”.'])
  assert.equal(document.querySelector('.rows .empty')?.textContent, messages()[0])
  assert.ok(!document.querySelector('[role="listbox"]'))

  await search('')
  await act(() => t.mock.timers.tick(500))
  assert.deepEqual(messages(), [])
})

test('a typing pause announces the same result again after a character is typed and deleted', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {input, router} = await openSearch(t)
  const statuses = [...document.querySelectorAll('[role="status"]')]
  const messages = () => statuses.map((status) => status.textContent).filter(Boolean)
  const message = '1 note matches “Orchard”.'
  const advance = (ms: number) => act(() => t.mock.timers.tick(ms))
  await advance(500)
  assert.deepEqual(messages(), [message])

  const updates: string[] = []
  const observer = new dom.MutationObserver((records) => {
    for (const {target} of records) updates.push(target.textContent ?? '')
  })
  for (const status of statuses) observer.observe(status, {childList: true, characterData: true, subtree: true})
  t.after(() => observer.disconnect())
  const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')!.set!
  const type = (value: string) => act(() => {
    setValue.call(input, value)
    input.dispatchEvent(new dom.Event('input', {bubbles: true}))
  })

  input.focus()
  await type('Orchardx')
  assert.equal(router.state.location.search.q, 'Orchardx')
  await advance(100)
  await type('Orchard')
  assert.equal(router.state.location.search.q, 'Orchard')
  await advance(299)
  assert.deepEqual(updates, [])

  await advance(1)
  assert.deepEqual(updates.filter(Boolean), [message])
  assert.deepEqual(messages(), [message])
  await advance(500)
  assert.deepEqual(updates.filter(Boolean), [message])
})

async function openHeld(t: TestContext) {
  let show = (_: {s: Search; notes: Note[]}) => {}
  function Notes() {
    const [state, setState] = useState({s: {q: 'Orchard'} as Search, notes: lib.notes})
    show = setState
    const world = {...w, lib: {...lib, notes: state.notes}}
    return createElement(NoteList, {w: world, s: state.s, found: visibleNotes(state.notes, state.s, w.shelf), onMenu() {}, onNew: null, onOpen() {}})
  }
  const router = createRouter({
    routeTree: createRootRoute({validateSearch: parseSearch}),
    history: createMemoryHistory({initialEntries: ['/?q=Orchard']}),
    isServer: false,
  })
  const client = new QueryClient()
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    client.clear()
  })
  await act(() => root.render(createElement(QueryClientProvider, {
    client, children: createElement(RouterContextProvider, {router, children: createElement(Notes)}),
  })))
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search notes"]')!
  const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')!.set!
  const type = (value: string) => act(() => {
    setValue.call(input, value)
    input.dispatchEvent(new dom.Event('input', {bubbles: true}))
  })
  const statuses = [...document.querySelectorAll('[role="status"]')]
  const messages = () => statuses.map((status) => status.textContent).filter(Boolean)
  return {input, type, messages, show: (s: Search, notes = lib.notes) => act(() => show({s, notes}))}
}

test('a late address update from an earlier keystroke never undoes newer typing', async (t) => {
  const {input, type, show} = await openHeld(t)
  input.focus()
  await type('Or')
  await type('Orc')
  await show({q: 'Or'})
  assert.equal(input.value, 'Orc', 'the echo of an earlier keystroke keeps what was typed since')
  await show({q: 'Orc'})
  assert.equal(input.value, 'Orc')

  await type('')
  await show({})
  assert.equal(input.value, '')
  await show({q: 'Harbor'})
  assert.equal(input.value, 'Harbor', 'a search set from elsewhere still fills the field')
  await type('Harbo')
  await show({q: 'Orchard'})
  assert.equal(input.value, 'Orchard', 'a search set from elsewhere wins over an echo still on its way')
  await show({q: 'Harbo'})
  assert.equal(input.value, 'Harbo', 'once a search comes from elsewhere, older keystrokes no longer count as echoes')
})

test('a settled search is said once; notes changing under it are not said again', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {messages, show} = await openHeld(t)
  await act(() => t.mock.timers.tick(500))
  assert.deepEqual(messages(), ['1 note matches “Orchard”.'])

  const updates: string[] = []
  const observer = new dom.MutationObserver((records) => {
    for (const {target} of records) updates.push(target.textContent ?? '')
  })
  for (const status of document.querySelectorAll('[role="status"]')) observer.observe(status, {childList: true, characterData: true, subtree: true})
  t.after(() => observer.disconnect())
  await show({q: 'Orchard'}, [...lib.notes, note('Orchard walk')])
  await act(() => t.mock.timers.tick(500))
  assert.deepEqual(updates, [], 'a synced or edited note does not speak over what the reader is doing')
  assert.match(document.querySelector('[data-testid="list-head"]')!.textContent!, /2 notes/)
})

test('the result said after a pause counts the notes as they are when it is said', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {messages, show} = await openHeld(t)
  await show({q: 'Harbor'})
  await act(() => t.mock.timers.tick(150))
  await show({q: 'Harbor'}, [...lib.notes, note('Harbor lights')])
  await act(() => t.mock.timers.tick(150))
  assert.deepEqual(messages(), ['2 notes match “Harbor”.'])
  await act(() => t.mock.timers.tick(500))
  assert.deepEqual(messages(), ['2 notes match “Harbor”.'])
})
