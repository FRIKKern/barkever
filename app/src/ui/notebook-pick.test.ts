import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import type {NoteDoc} from '../replica/note.ts'
import type {World} from './world.ts'

class Quiet extends BroadcastChannel {
  constructor(name: string) {
    super(name)
    ;(this as unknown as {unref(): void}).unref()
  }
}
const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, BroadcastChannel: Quiet})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {NotebookPick} = await import('./Organize.tsx')
const {nameReplica} = await import('../replica/db.ts')
const {mergeLocal} = await import('../replica/merge.ts')
const {move} = await import('../replica/organize.ts')
await unregister()
nameReplica('barkever-notebook-pick-test')
const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})

type Write = NonNullable<Parameters<typeof NotebookPick>[0]['write']>

const shelf = shelve([
  {id: 'a', name: 'Inbox', parent: null},
  {id: 'b', name: 'Home', parent: null},
  {id: 'c', name: 'Ideas', parent: null},
  {id: 'd', name: 'Work', parent: null},
  {id: 'd1', name: 'Plans', parent: 'd'},
])
const w = {shelf, tags: []} as unknown as World
const note = (notebook: string | null): Note => ({id: 'n1', title: 'A note', notebook, tags: [], blocks: [], links: [], updatedAt: '2026-12-01T09:30:00Z', rev: 'r', conflicts: [], gen: 0})

function mount() {
  const host = document.createElement('div')
  const away = document.createElement('textarea')
  document.body.replaceChildren(host, away)
  const root = createRoot(host as unknown as Element)
  const calls: [string | null, string][] = []
  const answers: ((ok: true | undefined) => void)[] = []
  const write: Write = (from, to) => {
    calls.push([from, to])
    return new Promise((done) => answers.push(done))
  }
  const select = () => document.querySelector('[data-testid=notebook-pick]') as unknown as HTMLSelectElement
  return {
    calls, away, select,
    show: (at: string | null) => act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(NotebookPick, {w, note: note(at), write})}))),
    pick: (to: string) =>
      act(() => {
        select().focus()
        select().value = to
        select().dispatchEvent(new window.Event('change', {bubbles: true}) as unknown as Event)
      }),
    answer: (i: number, ok: true | undefined) => act(async () => answers[i](ok)),
    said: () => document.querySelector('[data-testid=notebook-said]')?.textContent ?? null,
    spoken: () => document.querySelector('[data-testid=notebook-said]')?.children.length ?? 0,
    alert: () => document.getElementById('heard')?.textContent ?? '',
    unmount: () => act(async () => root.unmount()),
  }
}

const start = async (t: {after: (fn: () => Promise<void>) => void}, at: string | null) => {
  const v = mount()
  let gone = false
  t.after(() => (gone ? Promise.resolve() : v.unmount()))
  await v.show(at)
  return {...v, unmount: () => ((gone = true), v.unmount())}
}

test('a keyboard pass through the list writes one move at a time, skips the notebooks passed over, and says once where the note went', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pick('c')
  await v.pick('d')
  await v.pick('d')
  assert.deepEqual(v.calls, [['a', 'b']])
  assert.equal(v.select().value, 'd')
  assert.equal(v.said(), '')

  await v.answer(0, true)
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'd']])
  assert.equal(v.said(), '', 'nothing is said for a notebook the user only passed over')

  await v.answer(1, true)
  assert.equal(v.said(), 'Moved to Work.')
  assert.equal(v.spoken(), 1)
  assert.equal(v.select().value, 'd')
  assert.equal(v.calls.length, 2)
})

test('a pick right after a saved move, before the note is drawn again, moves from where the note now is', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pick('c')
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'c']])
  await v.answer(1, true)
  assert.equal(v.said(), 'Moved to Ideas.')

  await v.show('b')
  assert.equal(v.select().value, 'c', 'the late redraw of the first move does not undo the newer one')
  await v.pick('d')
  assert.deepEqual(v.calls.at(-1), ['c', 'd'])
})

test('a quick second pick, saved through the replica merge, makes no conflict copy of the user’s own move', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pick('c')
  await v.answer(1, true)
  const AT = '2026-12-12T22:00:00.000Z'
  const synced: NoteDoc = {_id: 'n1', _type: 'note', _rev: 'r0', title: 'A note', notebook: {_type: 'reference', _ref: 'a'}, tags: [], links: [], body: {blocks: []}}
  const saved = v.calls.reduce((n, [from, to], i) => mergeLocal(n, ...move(n, from, to), AT, `local-${i}`, 'A', synced), synced)
  assert.equal(saved.notebook?._ref, 'c')
  assert.deepEqual(saved.conflicts ?? [], [])
})

test('a move made elsewhere after a saved move takes over: the next pick moves from there', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.show('c')
  assert.equal(v.select().value, 'c')
  await v.pick('d')
  assert.deepEqual(v.calls, [['a', 'b'], ['c', 'd']])
})

test('a move made elsewhere while a pass saves is newer than the last saved move: after a failed step the pass moves from there', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pick('c')
  await v.answer(0, true)
  await v.show('d')
  await v.pick('d1')
  await v.answer(1, undefined)
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'c'], ['d', 'd1']])
})

test('a move back to the old notebook made elsewhere, between a saved move and its redraw, shows after the next change to the note', {todo: 'the notebook never changes from where it was drawn, so nothing tells the picker; needs an ordering signal on the note that a stale snapshot cannot fake'}, async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.show('a')
  assert.equal(v.select().value, 'a')
})

test('choosing the notebook already shown writes nothing', async (t) => {
  const v = await start(t, 'a')
  await v.pick('a')
  assert.deepEqual(v.calls, [])
  await v.pick('b')
  await v.pick('b')
  assert.deepEqual(v.calls, [['a', 'b']])
})

test('an answer for an earlier pick, or a list refresh it caused, never shows or says that notebook over the newer pick', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pick('d1')
  await v.answer(0, true)
  assert.equal(v.select().value, 'd1')
  assert.equal(v.said(), '')

  await v.answer(1, true)
  await v.show('b')
  assert.equal(v.select().value, 'd1', 'the refresh from the first move arrived late')
  assert.equal(v.said(), 'Moved to Work › Plans.')

  await v.show('d1')
  assert.equal(v.select().value, 'd1')
  await v.show('c')
  assert.equal(v.select().value, 'c', 'a move made elsewhere afterwards is shown')
})

test('a move from elsewhere that arrives while a pick saves does not show over the pick, which lands after it', async (t) => {
  const v = await start(t, 'a')
  await v.pick('d')
  await v.show('c')
  assert.equal(v.select().value, 'd')
  await v.answer(0, true)
  assert.equal(v.select().value, 'd')
  assert.equal(v.said(), 'Moved to Work.')
  await v.show('d')
  assert.equal(v.select().value, 'd')
})

test('a move the device could not confirm says so, claims nothing, and shows where the note is', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  assert.equal(v.select().value, 'b')
  await v.answer(0, undefined)
  assert.equal(v.select().value, 'a')
  assert.equal(v.alert(), 'Couldn’t confirm the move to Home.')
  assert.equal(v.said(), '')

  await v.show('b')
  assert.equal(v.select().value, 'b', 'if the move did land, the list says so')
})

test('a pass where a notebook in between fails still moves to the last pick and says only that', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pick('d')
  await v.answer(0, undefined)
  assert.deepEqual(v.calls, [['a', 'b'], ['a', 'd']])
  await v.answer(1, true)
  assert.equal(v.alert(), '')
  assert.equal(v.said(), 'Moved to Work.')
})

test('leaving the note while a move saves: the last pick is still written, and nothing is said or shown afterwards', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pick('d')
  await v.unmount()
  await v.answer(0, true)
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'd']])
  await v.answer(1, undefined)
  assert.equal(v.alert(), '')
  assert.equal(v.said(), null)
})

test('a move never takes focus: it stays on the picker, or wherever the user went while it saved', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  assert.equal(document.activeElement, v.select())

  await v.pick('c')
  await act(() => v.away.focus())
  await v.answer(1, undefined)
  assert.equal(document.activeElement, v.away)
})

test('No notebook is shown for an unfiled note, and choosing it again writes nothing', async (t) => {
  const v = await start(t, null)
  assert.equal(v.select().value, '')
  assert.equal(v.select().options[0].textContent, 'No notebook')
  await v.pick('b')
  await v.pick('')
  assert.deepEqual(v.calls, [[null, 'b']])
})

test('the picker shows keyboard focus with an outline, since its select draws none', () => {
  const css = readFileSync(new URL('../styles/editor.css', import.meta.url), 'utf8')
  assert.match(css, /\.nbchip select \{[^}]*outline: 0/)
  assert.match(css, /\.nbchip\.pick:has\(select:focus-visible\) \{ outline: 2px solid var\(--c-accent\)/)
})
