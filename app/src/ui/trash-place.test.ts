import {Window} from 'happy-dom'
import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {register} from 'tsx/esm/api'
import type {NoteDoc} from '../replica/note.ts'
import type {World} from './world.ts'

const window = new Window({url: 'https://barkever.test/'})
const {document} = window
Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  HTMLButtonElement: window.HTMLButtonElement,
  Node: window.Node,
  CSS: window.CSS,
  MutationObserver: window.MutationObserver,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  BroadcastChannel: class {
    onmessage = null
    postMessage() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
})

const {newDevice, use} = await import('../chaos/fake-db.ts')
use(newDevice('dev-boot'))
const unregister = register()
const {act, createElement, useEffect, useState} = await import('react')
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const {TrashList} = await import('./Trash.tsx')
const {onChange} = await import('../replica/bus.ts')
const {forgetJournal} = await import('../replica/journal.ts')
const {toNote} = await import('../lib/note-docs.ts')
const {newestTrashed, split} = await import('../lib/trash.ts')
const {indexLinks} = await import('../lib/links.ts')
const {shelve} = await import('../lib/notebooks.ts')
await unregister()
after(() => window.happyDOM.close())

type Device = ReturnType<typeof newDevice>

const doc = (id: string, title: string, trashed: string): NoteDoc => ({_id: id, _type: 'note', _rev: `r-${id}`, title, body: {blocks: []}, trashed})

function device(titles: string[]): Device {
  const d = newDevice('dev-trash')
  use(d)
  forgetJournal()
  titles.forEach((title, i) => {
    const id = title.toLowerCase()
    d.stores.notes.set(id, doc(id, title, `2026-12-0${9 - i}T10:00:00.000Z`))
    d.stores.rows.set(id, {id, rev: `r-${id}`})
  })
  return d
}

function worldOf(d: Device): World {
  const lib = {...split([...d.stores.notes.values()].map((n) => toNote(n as NoteDoc))), notebooks: []}
  return {lib, trash: newestTrashed(lib.trash), links: indexLinks(lib), shelf: shelve([]), prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []}
}

function Live({d}: {d: Device}) {
  const [w, setW] = useState(() => worldOf(d))
  useEffect(() => onChange(() => setW(worldOf(d))), [d])
  return createElement(TrashList, {w, s: {view: 'trash'}, onMenu() {}})
}

const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

async function mount(t: {after: (fn: () => void) => void}, d: Device) {
  document.body.innerHTML = '<div id="root"></div>'
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  await act(async () => root.render(createElement(RouterContextProvider, {router, children: createElement(Live, {d})})))
  t.after(() => act(() => root.unmount()))
  const q = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null
  const control = (id: string, name: string) => q(`[data-note-id="${id}"] [data-testid="${name}"]`)!
  const press = async (el: HTMLElement) => {
    el.focus()
    await act(async () => el.click())
    await settle()
  }
  const said = () => q('[data-testid="trash-said"]')!
  const focused = () => {
    const el = document.activeElement as unknown as HTMLElement | null
    if (!el || el === (document.body as unknown as HTMLElement)) return 'nothing'
    return [el.closest<HTMLElement>('[data-note-id]')?.dataset.noteId, el.dataset.testid].filter(Boolean).join(' ')
  }
  const gone = (id: string) => !q(`[data-note-id="${id}"]`)
  return {q, control, press, said, focused, gone}
}

test('Restore moves focus to the same button on the next row, then the previous one, and says what it restored', async (t) => {
  const d = device(['Alpha', 'Beta', 'Gamma'])
  const ui = await mount(t, d)
  assert.equal(ui.said().getAttribute('role'), 'status')
  assert.equal(ui.said().textContent, '')

  await ui.press(ui.control('beta', 'trash-restore'))
  assert.ok(ui.gone('beta'))
  assert.equal(ui.focused(), 'gamma trash-restore')
  assert.equal(ui.said().textContent, 'Restored “Beta”.')

  await ui.press(ui.control('gamma', 'trash-restore'))
  assert.equal(ui.focused(), 'alpha trash-restore')
  assert.equal(ui.said().textContent, 'Restored “Gamma”.')
})

test('Delete forever keeps the place on the next row’s Delete forever, and the last one lands on the empty Trash message', async (t) => {
  const d = device(['Alpha', 'Beta'])
  const asked: string[] = []
  Object.assign(globalThis, {confirm: (q: string) => (asked.push(q), true)})
  const ui = await mount(t, d)

  await ui.press(ui.control('alpha', 'trash-forever'))
  assert.equal(asked.length, 1)
  assert.equal(d.stores.notes.has('alpha'), false)
  assert.equal(ui.focused(), 'beta trash-forever')
  assert.equal(ui.said().textContent, 'Deleted “Alpha” forever.')

  await ui.press(ui.control('beta', 'trash-forever'))
  assert.equal(ui.focused(), 'trash-empty-state')
  assert.match(ui.q('[data-testid="trash-empty-state"]')!.textContent, /^Trash is empty/)
})

test('Empty Trash lands focus on the empty Trash message and says how many notes went', async (t) => {
  const d = device(['Alpha', 'Beta', 'Gamma'])
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, d)

  await ui.press(ui.q('[data-testid="trash-empty"]')!)
  assert.equal(d.stores.notes.size, 0)
  assert.equal(ui.focused(), 'trash-empty-state')
  assert.equal(ui.said().textContent, 'Deleted 3 notes forever.')
})

test('a restore this device could not write or read back says it cannot tell, with Try again, keeps focus, and Try again restores once and keeps the place', async (t) => {
  const d = device(['Alpha', 'Beta'])
  const ui = await mount(t, d)

  use(undefined as never)
  t.mock.method(console, 'warn', () => {})
  await ui.press(ui.control('alpha', 'trash-restore'))
  assert.equal(ui.focused(), 'alpha trash-restore')
  assert.match(ui.said().className, /failed/)
  assert.equal(ui.said().textContent, 'Couldn’t tell whether “Alpha” was restored.Try again')
  assert.ok(d.stores.notes.get('alpha') && (d.stores.notes.get('alpha') as NoteDoc).trashed)

  use(d)
  const before = d.stores.outbox.size
  await ui.press(ui.q('[data-testid="trash-retry"]')!)
  assert.equal((d.stores.notes.get('alpha') as NoteDoc).trashed, undefined)
  assert.equal(d.stores.outbox.size, before + 1)
  assert.ok(!ui.q('[data-testid="trash-retry"]'))
  assert.equal(ui.said().textContent, 'Restored “Alpha”.')
  assert.equal(ui.focused(), 'beta trash-restore')
})

test('a row that leaves Trash while nothing in the list has focus does not pull focus into the list', async (t) => {
  const d = device(['Alpha', 'Beta'])
  const ui = await mount(t, d)
  const {restoreNote} = await import('../replica/local.ts')
  await act(() => restoreNote('alpha'))
  await settle()
  assert.ok(ui.gone('alpha'))
  assert.equal(ui.focused(), 'nothing')
})

test('Try again that fails again is said again: the line is a new node, not the same text left in place', async (t) => {
  const d = device(['Alpha', 'Beta'])
  const ui = await mount(t, d)

  use(undefined as never)
  t.mock.method(console, 'warn', () => {})
  await ui.press(ui.control('alpha', 'trash-restore'))
  const first = ui.said().firstElementChild
  assert.equal(first?.textContent, 'Couldn’t tell whether “Alpha” was restored.')

  await ui.press(ui.q('[data-testid="trash-retry"]')!)
  const again = ui.said().firstElementChild
  assert.equal(again?.textContent, 'Couldn’t tell whether “Alpha” was restored.')
  assert.notEqual(again, first)
  assert.equal(first?.isConnected, false)
  use(d)
})

test('Try again on Delete forever after the note was restored elsewhere deletes nothing and drops the stale error', async (t) => {
  const d = device(['Alpha', 'Beta'])
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, d)

  use(undefined as never)
  t.mock.method(console, 'warn', () => {})
  await ui.press(ui.control('alpha', 'trash-forever'))
  assert.equal(ui.said().textContent, 'Couldn’t tell whether “Alpha” was deleted.Try again')

  use(d)
  const {restoreNote} = await import('../replica/local.ts')
  await act(() => restoreNote('alpha'))
  await settle()
  await ui.press(ui.q('[data-testid="trash-retry"]')!)
  assert.ok(d.stores.notes.has('alpha'))
  assert.equal((d.stores.notes.get('alpha') as NoteDoc).trashed, undefined)
  assert.ok(!ui.q('[data-testid="trash-retry"]'))
  assert.equal(ui.said().textContent, '')
})
