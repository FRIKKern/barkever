import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import {when} from '../lib/when.ts'
import {parseSearch, visibleNotes} from '../lib/scope.ts'
import type {World} from './world.ts'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS, IntersectionObserver: dom.IntersectionObserver,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  scrollTo: dom.scrollTo.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider, useLocation} = await import('@tanstack/react-router')
const unregister = register()
const {NoteList} = await import('./NoteList.tsx')
await unregister()

const note = (id: string, title: string, updatedAt: string, more: Partial<Note> = {}): Note => ({
  id, title, notebook: null, tags: [], blocks: [], links: [], updatedAt, rev: '', conflicts: [], gen: 0, ...more,
})
const filler = Array.from({length: 148}, (_, i) => note(`f${String(i).padStart(3, '0')}`, `Filler ${i}`, new Date(Date.UTC(2026, 8, 1) - i * 60_000).toISOString()))
const notebooks = [{id: 'work', name: 'Work', parent: null}]
const lib = {
  notes: [
    note('orchard', 'Orchard', '2026-10-02T09:00:00.000Z', {
      notebook: 'work', links: ['blank'],
      blocks: [{id: 'p', type: 'paragraph', text: 'Apples ripen in the north row'}],
      conflicts: [{_key: 'c', at: '2026-10-01T09:00:00.000Z', clash: ['title']}],
    }),
    note('blank', '', '2026-10-01T09:00:00.000Z'),
    ...filler,
  ],
  notebooks,
  trash: [],
}
const w: World = {
  lib, links: indexLinks(lib), shelf: shelve(notebooks), trash: [], prefs: {recents: [], shortcuts: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

async function open(t: TestContext, at: string) {
  function Notes() {
    const s = parseSearch(useLocation().search)
    return createElement(NoteList, {w, s, found: visibleNotes(w.lib.notes, s, w.shelf), onMenu() {}, onNew: null, onOpen() {}})
  }
  const router = createRouter({
    routeTree: createRootRoute({validateSearch: parseSearch}),
    history: createMemoryHistory({initialEntries: [at]}),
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
  return router
}

const options = () => [...document.querySelectorAll('[role="option"]')]
const row = (id: string) => document.querySelector(`[role="option"][data-note-id="${id}"]`)!
const listName = () => document.querySelector('[role="listbox"]')?.getAttribute('aria-label')

test('each row is heard as one short sentence: title, notebook, when, versions and links, with the snippet as its description', async (t) => {
  await open(t, '/?n=orchard')
  assert.equal(row('orchard').getAttribute('aria-label'), `Orchard, in Work, edited ${when(lib.notes[0].updatedAt)}, 2 versions, 1 linked note`)
  assert.equal(row('blank').getAttribute('aria-label'), `Untitled, edited ${when(lib.notes[1].updatedAt)}, 1 linked note`)
  assert.equal(row('f000').getAttribute('aria-label'), `Filler 0, edited ${when(filler[0].updatedAt)}`)
  const described = document.getElementById(row('orchard').getAttribute('aria-describedby') ?? '')
  assert.equal(described?.textContent, 'Apples ripen in the north row')
  assert.equal(document.getElementById(row('blank').getAttribute('aria-describedby') ?? '')?.textContent, 'No text yet')
  const ids = options().map((o) => o.getAttribute('aria-describedby'))
  assert.equal(new Set(ids).size, ids.length, 'every row points at its own snippet')
  assert.equal(row('orchard').querySelector('.lk')?.getAttribute('title'), '1 linked note')
})

test('the list says where you are and how many notes it holds, and each row its place among all of them', async (t) => {
  const router = await open(t, '/')
  assert.equal(listName(), 'All notes, 150 notes')
  assert.equal(options().length, 100, 'only the first page is in the page')
  assert.ok(options().every((o) => o.getAttribute('aria-setsize') === '150'))
  assert.deepEqual(options().map((o) => Number(o.getAttribute('aria-posinset'))), Array.from({length: 100}, (_, i) => i + 1))

  await act(() => void router.navigate({to: '/', search: {nb: 'work'}}))
  assert.equal(listName(), 'Work, 1 note')
  await act(() => void router.navigate({to: '/', search: {q: 'Orchard'}}))
  assert.equal(listName(), 'Notes matching “Orchard”, 1 note')
  assert.equal(row('orchard').getAttribute('aria-setsize'), '1')
})

test('the open note is the one selected row, and keeps its true place when it lies past the first page', async (t) => {
  const router = await open(t, '/?n=f140')
  const selected = () => options().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.getAttribute('data-note-id'))
  assert.deepEqual(selected(), ['f140'])
  assert.equal(row('f140').getAttribute('aria-posinset'), '143')
  assert.equal(row('f140').getAttribute('aria-setsize'), '150')
  await act(() => void router.navigate({to: '/', search: {n: 'orchard'}}))
  assert.deepEqual(selected(), ['orchard'])
  assert.equal(row('orchard').getAttribute('aria-posinset'), '1')
})
