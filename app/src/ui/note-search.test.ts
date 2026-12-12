import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {Window, type HTMLButtonElement, type HTMLInputElement} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import {parseSearch, visibleNotes} from '../lib/scope.ts'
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

test('one live region reports the settled result count and no matches without stale messages', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {router} = await openSearch(t)
  const status = document.querySelector('[role="status"]')!
  assert.ok(status)
  assert.equal(status.getAttribute('aria-atomic'), 'true')
  assert.equal(document.querySelectorAll('[role="status"], [aria-live]').length, 1)
  const search = (q: string) => act(() => void router.navigate({to: '/', search: {q}}))
  await act(() => t.mock.timers.tick(200))
  await search('Harbor')
  await act(() => t.mock.timers.tick(150))
  assert.equal(status.textContent, '')
  await act(() => t.mock.timers.tick(500))
  assert.equal(status.textContent, '1 note matches “Harbor”.')

  await search('zzzx')
  await act(() => t.mock.timers.tick(500))
  assert.ok(document.querySelector('[role="status"]') === status, 'the same live region stays mounted')
  assert.equal(status.textContent, 'Nothing matches “zzzx”.')
  assert.equal(document.querySelector('.rows .empty')?.textContent, status.textContent)
  assert.ok(!document.querySelector('[role="listbox"]'))

  await search('')
  await act(() => t.mock.timers.tick(500))
  assert.equal(status.textContent, '')
})
