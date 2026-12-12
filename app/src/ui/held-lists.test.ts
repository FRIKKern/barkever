import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {BroadcastChannel as NodeChannel} from 'node:worker_threads'
import {test} from 'node:test'
import {act, createElement, createRef} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window, type HTMLTextAreaElement} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {validate} from 'portable-doc/packages/validate/index.js'
import {newDevice, use} from '../chaos/fake-db.ts'
import type {Linker} from '../lib/link-pick.ts'
import type {Block, Note} from '../lib/model.ts'
import type {NoteDoc} from '../replica/note.ts'
import type {BodyHandle} from './BodyCanvas.tsx'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    return found.url.endsWith('/src/replica/db.ts') ? {...found, url: new URL('../chaos/fake-db.ts', import.meta.url).href} : found
  },
})

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  getSelection: dom.getSelection.bind(dom),
  fetch: () => Promise.reject(new TypeError('offline')),
  IS_REACT_ACT_ENVIRONMENT: true,
  BroadcastChannel: class extends NodeChannel {
    constructor(name: string) {
      super(name)
      this.unref()
    }
  },
})
use(newDevice('held-boot'))
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const unregister = register()
const {BodyCanvas} = await import('./BodyCanvas.tsx')
const {NoteDocument} = await import('./NoteDocument.tsx')
await unregister()

const linker: Linker = {title: () => undefined, pick: () => [], resolve: () => ({missing: true}), preview: () => ({title: '', excerpt: '', subtitle: ''})}

async function holdAndLeave(id: string, typed: string): Promise<Block[]> {
  const device = newDevice(`held-${id}`)
  use(device)
  const doc: NoteDoc = {_id: id, _type: 'note', _rev: 'r1', title: 'Shopping', tags: [], body: {blocks: []}}
  device.stores.notes.set(id, doc)
  const note: Note = {id, title: 'Shopping', notebook: null, tags: [], blocks: [], links: [], updatedAt: '2026-12-12', rev: 'r1', conflicts: [], gen: 1}
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory(), isServer: false})
  const handle = createRef<BodyHandle>()
  const root = createRoot(document.body as unknown as HTMLElement)
  await act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(BodyCanvas, {note, s: {n: id}, handle, linker, toTitle() {}})})))
  await act(() => handle.current!.focus())
  const box = document.querySelector<HTMLTextAreaElement>('[data-testid="held"]')!
  assert.ok(box, 'the held box shows while the editor is not there')
  box.value = typed
  await act(() => void box.dispatchEvent(new dom.Event('input', {bubbles: true})))
  await act(() => root.unmount())
  for (let i = 0; i < 50 && !(device.stores.notes.get(id) as NoteDoc).body?.blocks.length; i++) await new Promise((ok) => setTimeout(ok, 10))
  return (device.stores.notes.get(id) as NoteDoc).body!.blocks as Block[]
}

const shown = (blocks: Block[]) => {
  const page = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})
  page.document.body.innerHTML = renderToStaticMarkup(createElement(RouterContextProvider, {router, children: createElement(NoteDocument, {blocks, s: {}, title: () => undefined})}))
  return page.document
}

const items = (b: Block) => b.items?.map((it) => (typeof it === 'object' && !Array.isArray(it) ? [it.content?.map((c) => c.value).join(''), it.checked] : it))

test('a checklist typed before the editor loads is saved as a checklist, ticks kept', async () => {
  const blocks = await holdAndLeave('tasks', 'Before the trip\n- [ ] milk\n- [x] bread\n* [X] eggs')
  assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'list'])
  assert.equal(blocks[1].task, true)
  assert.deepEqual(items(blocks[1]), [['milk', false], ['bread', true], ['eggs', true]])
  assert.ok(validate({blocks}).ok)
  const page = shown(blocks)
  assert.deepEqual([...page.querySelectorAll('ul.tasks > li .li-t')].map((li) => li.textContent), ['milk', 'bread', 'eggs'])
  assert.equal(page.querySelectorAll('ul.tasks > li.done').length, 2)
})

test('bullets and numbers typed before the editor loads are saved as lists, a number keeps where it starts', async () => {
  const blocks = await holdAndLeave('lists', '- tent\n+ rope\n\n3. pack\n4) drive\nDone.')
  assert.deepEqual(blocks.map((b) => [b.type, b.ordered, b.start]), [['list', false, undefined], ['list', true, 3], ['paragraph', undefined, undefined]])
  assert.deepEqual(items(blocks[0]), [['tent', undefined], ['rope', undefined]])
  assert.deepEqual(items(blocks[1]), [['pack', undefined], ['drive', undefined]])
  assert.ok(validate({blocks}).ok)
  const page = shown(blocks)
  assert.deepEqual([...page.querySelectorAll('ol[start="3"] > li')].map((li) => li.textContent), ['pack', 'drive'])
})

test('plain lines and a lone dash typed before the editor loads stay as they were typed', async () => {
  const blocks = await holdAndLeave('plain', 'Nine knots.\n-\n-not a list\n2024 was long.')
  assert.deepEqual(blocks.map((b) => [b.type, b.content?.map((c) => c.value).join('')]), [
    ['paragraph', 'Nine knots.'], ['paragraph', '-'], ['paragraph', '-not a list'], ['paragraph', '2024 was long.'],
  ])
})
