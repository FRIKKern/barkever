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
const {BURST_MS} = await import('./NotebookChoice.tsx')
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
const note = (notebook: string | null, gen: number): Note => ({id: 'n1', title: 'A note', notebook, tags: [], blocks: [], links: [], updatedAt: '2026-12-01T09:30:00Z', rev: 'r', conflicts: [], gen})

type Clock = {tick(ms: number): void}

function mount(clock: Clock) {
  const host = document.createElement('div')
  const away = document.createElement('textarea')
  document.body.replaceChildren(host, away)
  const root = createRoot(host as unknown as Element)
  const calls: [string | null, string][] = []
  const answers: ((gen: number | undefined) => void)[] = []
  const write: Write = (from, to) => {
    calls.push([from, to])
    return new Promise((done) => answers.push(done))
  }
  const heard: string[] = []
  new window.MutationObserver((changes) => {
    for (const c of changes) if ((c.target as unknown as HTMLElement).dataset?.testid === 'notebook-said') for (const n of c.addedNodes) heard.push(n.textContent ?? '')
  }).observe(window.document.body, {childList: true, subtree: true})
  const select = () => document.querySelector('[data-testid=notebook-pick]') as unknown as HTMLSelectElement
  return {
    calls, away, select,
    wrote: () => JSON.stringify(calls),
    heard: () => heard.join(' | '),
    wait: (ms: number) => act(async () => clock.tick(ms)),
    pause: () => act(async () => clock.tick(BURST_MS)),
    show: (at: string | null, gen = 0) => act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(NotebookPick, {w, note: note(at, gen), write})}))),
    pick: (to: string) =>
      act(() => {
        select().focus()
        select().value = to
        select().dispatchEvent(new window.Event('change', {bubbles: true}) as unknown as Event)
      }),
    answer: (i: number, ok: true | undefined, gen = 0) => act(async () => answers[i](ok && gen)),
    said: () => document.querySelector('[data-testid=notebook-said]')?.textContent ?? null,
    spoken: () => document.querySelector('[data-testid=notebook-said]')?.children.length ?? 0,
    alert: () => document.getElementById('heard')?.textContent ?? '',
    unmount: () => act(async () => root.unmount()),
  }
}

type T = {after: (fn: () => Promise<void>) => void; mock: {timers: Clock & {enable(o: {apis: 'setTimeout'[]}): void}}}

const start = async (t: T, at: string | null) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const v = mount(t.mock.timers)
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
  assert.equal(v.wrote(), '[["a","b"]]', 'nothing more is written while the keys keep coming')
  assert.equal(v.said(), '', 'nothing is said for a notebook the user only passed over')

  await v.pause()
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'd']])
  assert.equal(v.said(), '')

  await v.answer(1, true)
  assert.equal(v.said(), 'Moved to Work.')
  assert.equal(v.heard(), 'Moved to Work.')
  assert.equal(v.select().value, 'd')
  assert.equal(v.calls.length, 2)
})

test('a pick right after a saved move, before the note is drawn again, moves from where the note now is', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pause()
  await v.pick('c')
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'c']])
  await v.answer(1, true)
  await v.pause()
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
  await v.pause()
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
  await v.pause()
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
  await v.pause()
  await v.show('d')
  await v.pick('d1')
  await v.answer(1, undefined)
  await v.pause()
  assert.deepEqual(v.calls, [['a', 'b'], ['b', 'c'], ['d', 'd1']])
})

test('a move back to the old notebook made elsewhere, between a saved move and its redraw, shows, and the next pick moves from there', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pause()
  assert.equal(v.said(), 'Moved to Home.')
  await v.show('a')
  assert.equal(v.select().value, 'b', 'the same note drawn again is older than the move')
  await v.show('a', 1)
  assert.equal(v.select().value, 'a')
  assert.equal(v.said(), 'Moved to Home.', 'nothing more is said for a move made elsewhere')
  await v.pick('c')
  assert.deepEqual(v.calls, [['a', 'b'], ['a', 'c']])
})

test('a move back made elsewhere, drawn after a saved pick but before the keys pause, shows and claims nothing', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.show('a', 1)
  assert.equal(v.select().value, 'b', 'the keys have not paused')
  await v.pause()
  assert.equal(v.select().value, 'a')
  assert.equal(v.heard(), '')
  assert.equal(v.alert(), '')
  assert.deepEqual(v.calls, [['a', 'b']])
})

test('a move back made elsewhere during a pass is written over by the newer pick, which moves from there', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.show('a', 1)
  await v.pick('c')
  await v.pause()
  assert.deepEqual(v.calls, [['a', 'b'], ['a', 'c']])
  await v.answer(1, true, 1)
  assert.equal(v.select().value, 'c')
  assert.equal(v.heard(), 'Moved to Ideas.')
})

test('a change from elsewhere that reached the device before the pick landed, drawn after it, does not show over the pick', async (t) => {
  const v = await start(t, 'a')
  await v.pick('d')
  await v.answer(0, true, 1)
  await v.pause()
  await v.show('a', 1)
  assert.equal(v.select().value, 'd')
  assert.equal(v.heard(), 'Moved to Work.')
  await v.show('d', 1)
  assert.equal(v.select().value, 'd')
  await v.show('a', 2)
  assert.equal(v.select().value, 'a', 'a later change from elsewhere still shows')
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

  await v.pause()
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
  await v.pause()
  assert.equal(v.select().value, 'd')
  assert.equal(v.said(), 'Moved to Work.')
  await v.show('d')
  assert.equal(v.select().value, 'd')
})

test('a move from elsewhere drawn while a pick saves, after the burst, does not show over the pick or cut its message', async (t) => {
  const v = await start(t, 'a')
  await v.pick('d')
  await v.pause()
  await v.show('c')
  assert.equal(v.select().value, 'd')
  await v.answer(0, true)
  assert.equal(v.select().value, 'd')
  assert.equal(v.heard(), 'Moved to Work.')
})

test('a move the device could not confirm says so, claims nothing, and shows where the note is', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  assert.equal(v.select().value, 'b')
  await v.answer(0, undefined)
  await v.pause()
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
  await v.pause()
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

test('three picks 30 ms apart, each saved before the next key: two writes, ending on the last pick, and one message naming it', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.wait(30)
  await v.pick('c')
  await v.wait(30)
  await v.pick('d')
  assert.equal(v.wrote(), '[["a","b"]]')
  assert.equal(v.heard(), '', 'the first move landed, but the burst is not over')

  await v.pause()
  assert.equal(v.wrote(), '[["a","b"],["b","d"]]')
  assert.equal(v.heard(), '', 'nothing is claimed before the last write lands')
  await v.answer(1, true)
  assert.equal(v.heard(), 'Moved to Work.')
  await v.wait(BURST_MS * 3)
  assert.equal(v.wrote(), '[["a","b"],["b","d"]]')
  assert.equal(v.heard(), 'Moved to Work.')
})

test('a burst that ends back on the notebook already written writes nothing more and says that notebook once', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.wait(30)
  await v.pick('c')
  await v.wait(30)
  await v.pick('b')
  await v.pause()
  assert.equal(v.wrote(), '[["a","b"]]')
  assert.equal(v.heard(), 'Moved to Home.')
})

test('a pick made after the burst, while its save still runs, gives one follow-up write and one message', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.pause()
  await v.pick('c')
  await v.pause()
  assert.equal(v.wrote(), '[["a","b"]]', 'one write at a time')
  await v.answer(0, true)
  assert.equal(v.wrote(), '[["a","b"],["b","c"]]')
  assert.equal(v.heard(), '', 'the move to Home was superseded, so it is not said')
  await v.answer(1, true)
  assert.equal(v.heard(), 'Moved to Ideas.')
  assert.equal(v.select().value, 'c')
})

test('a failed last write in a burst says only the failure line, never Moved', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.wait(30)
  await v.pick('c')
  await v.pause()
  await v.answer(1, undefined)
  await v.wait(BURST_MS * 3)
  assert.equal(v.wrote(), '[["a","b"],["b","c"]]')
  assert.equal(v.heard(), '')
  assert.equal(v.alert(), 'Couldn’t confirm the move to Ideas.')
})

test('the note drawn in its new notebook during the burst does not swallow the message', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.show('b')
  assert.equal(v.heard(), '')
  await v.pause()
  assert.equal(v.heard(), 'Moved to Home.')
  assert.equal(v.select().value, 'b')
})

test('leaving the note during a burst writes the last pick at once, and nothing runs, is said or shown afterwards', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pick('d')
  await v.unmount()
  assert.equal(v.wrote(), '[["a","b"],["b","d"]]')
  await v.wait(BURST_MS * 3)
  await v.answer(1, true)
  await v.wait(BURST_MS * 3)
  assert.equal(v.wrote(), '[["a","b"],["b","d"]]')
  assert.equal(v.alert(), '')
  assert.equal(String(v.said()), 'null')
})

test('a move never takes focus: it stays on the picker, or wherever the user went while it saved', async (t) => {
  const v = await start(t, 'a')
  await v.pick('b')
  await v.answer(0, true)
  await v.pause()
  assert.equal(document.activeElement, v.select())

  await v.pick('c')
  await act(() => v.away.focus())
  await v.answer(1, undefined)
  await v.pause()
  assert.equal(v.alert(), 'Couldn’t confirm the move to Ideas.')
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
