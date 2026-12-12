import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Note} from '../lib/model.ts'
import type {Search} from '../lib/scope.ts'
import type {World} from './world.ts'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const win = new Window({url: 'http://localhost/', width: 1400, height: 900, settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent, matchMedia: win.matchMedia.bind(win), BroadcastChannel: class {
  onmessage = null
  postMessage() {}
  close() {}
}, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act, createElement, useState} = await import('react')
const {createRoot} = await import('react-dom/client')
const {QueryClient, QueryClientProvider} = await import('@tanstack/react-query')
const {hideRail, NoteTools, RAIL_ID, railShown, UNSURE_TRASH} = await import('./NoteTools.tsx')
await unregister()

const note = {id: 'n1', title: 'Pier log'} as Note
const world = (shortcuts: string[]) => ({prefs: {shortcuts}}) as unknown as World
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

type Gate = {promise: Promise<boolean | undefined>; land: (done: boolean | undefined) => void}
const gate = (): Gate => {
  let land!: Gate['land']
  const promise = new Promise<boolean | undefined>((r) => (land = r))
  return {promise, land}
}

function mount(opts: {shortcuts?: string[]; rail?: boolean | null} = {}) {
  document.body.innerHTML = '<input id="elsewhere" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const qc = new QueryClient()
  const gates: Gate[] = []
  const moved: string[] = []
  const closed: Search[] = []
  const move = () => {
    const g = gate()
    gates.push(g)
    return g.promise
  }
  const render = (s: Search, shortcuts = opts.shortcuts ?? [], rail = opts.rail ?? null) =>
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          {client: qc},
          createElement(NoteTools, {w: world(shortcuts), s, note, rail, locked: false, onRail: () => {}, onTrashed: (id: string) => moved.push(id), close: (at: Search) => closed.push(at), move}),
        ),
      ),
    )
  render({n: 'n1'})
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
  const click = (id: string) => act(() => q(id).click())
  return {root, render, q, click, gates, moved, closed}
}

test('the star keeps one name and says by pressed whether the note is in Shortcuts', () => {
  const t = mount()
  assert.equal(t.q('star').getAttribute('aria-label'), 'In Shortcuts')
  assert.equal(t.q('star').getAttribute('aria-pressed'), 'false')
  assert.equal(t.q('star').title, 'Add to Shortcuts')
  t.render({n: 'n1'}, ['n1'])
  assert.equal(t.q('star').getAttribute('aria-label'), 'In Shortcuts')
  assert.equal(t.q('star').getAttribute('aria-pressed'), 'true')
  assert.equal(t.q('star').title, 'Remove from Shortcuts')
  act(() => t.root.unmount())
})

test('Connections says whether the rail is open and which region it opens', () => {
  assert.equal(railShown(null, true), true)
  assert.equal(railShown(null, false), false)
  assert.equal(railShown(false, true), false)
  assert.equal(railShown(true, false), true)
  const t = mount()
  const b = t.q('rail-toggle')
  assert.equal(b.getAttribute('aria-label'), 'Connections')
  assert.equal(b.getAttribute('aria-controls'), RAIL_ID)
  assert.equal(b.getAttribute('aria-expanded'), 'true')
  t.render({n: 'n1'}, [], false)
  assert.equal(b.getAttribute('aria-expanded'), 'false')
  assert.equal(b.title, 'Show connections')
  act(() => t.root.unmount())
})

test('hiding the rail from inside it hands focus back to the Connections button', () => {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  function Harness() {
    const [open, setOpen] = useState(true)
    return createElement('div', null, createElement('button', {'aria-controls': RAIL_ID, 'aria-expanded': open, id: 'toggle'}), open && createElement('aside', {id: RAIL_ID}, createElement('button', {id: 'hide', onClick: () => hideRail(() => setOpen(false))})))
  }
  act(() => root.render(createElement(Harness)))
  document.getElementById('hide')!.focus()
  act(() => document.getElementById('hide')!.click())
  assert.equal(document.getElementById(RAIL_ID), null)
  assert.equal(document.activeElement?.id, 'toggle')
  act(() => root.unmount())
})

test('(d) a second Move to Trash while the first is writing sends nothing and says nothing twice', async () => {
  const t = mount()
  t.click('delete-note')
  t.click('delete-note')
  assert.equal(t.gates.length, 1)
  await act(async () => t.gates[0].land(true))
  await settle()
  assert.deepEqual(t.moved, ['n1'])
  assert.equal(t.closed.length, 1)
  act(() => t.root.unmount())
})

test('(a) a write that may not have landed claims nothing, keeps the note open, and a retry clears the doubt', async () => {
  const t = mount()
  t.click('delete-note')
  await act(async () => t.gates[0].land(undefined))
  await settle()
  assert.deepEqual(t.moved, [])
  assert.deepEqual(t.closed, [])
  assert.equal(t.q('trash-unsure').textContent, UNSURE_TRASH)
  assert.equal(t.q('trash-unsure').getAttribute('role'), 'status')
  assert.doesNotMatch(document.body.textContent ?? '', /Moved to Trash/)
  t.click('delete-note')
  assert.equal(t.q('trash-unsure').textContent, '')
  await act(async () => t.gates[1].land(true))
  await settle()
  assert.deepEqual(t.moved, ['n1'])
  act(() => t.root.unmount())
})

test('(b) closing the note after the write keeps the search the user has since typed', async () => {
  const t = mount()
  t.click('delete-note')
  t.render({n: 'n1', q: 'pier'})
  await act(async () => t.gates[0].land(true))
  await settle()
  assert.deepEqual(t.closed, [{n: 'n1', q: 'pier'}])
  act(() => t.root.unmount())
})

test('(c) a note left before its write lands is not closed from the gone editor, but the move is still told', async () => {
  const t = mount()
  t.click('delete-note')
  act(() => t.root.unmount())
  await t.gates[0].land(true)
  await settle()
  assert.deepEqual(t.closed, [])
  assert.deepEqual(t.moved, ['n1'])
})
