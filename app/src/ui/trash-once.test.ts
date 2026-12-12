import {Window} from 'happy-dom'
import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {register} from 'tsx/esm/api'
import type {NoteDoc} from '../replica/note.ts'
import type {World} from './world.ts'

// The router treats node as a server (no navigation) unless NODE_ENV is test.
process.env.NODE_ENV = 'test'
const window = new Window({url: 'http://localhost/'})
const {document} = window
Object.assign(globalThis, {
  window,
  self: window,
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
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  scrollTo: window.scrollTo.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
})

const {newDevice, use} = await import('../chaos/fake-db.ts')
use(newDevice('dev-boot'))
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider, useLocation} = await import('@tanstack/react-router')
const unregister = register()
const {act, createElement, useEffect, useState} = await import('react')
const {createRoot} = await import('react-dom/client')
const {TrashList, TrashedNote} = await import('./Trash.tsx')
const {onChange} = await import('../replica/bus.ts')
const {forgetJournal} = await import('../replica/journal.ts')
const {toNote} = await import('../lib/note-docs.ts')
const {newestTrashed, split} = await import('../lib/trash.ts')
const {indexLinks} = await import('../lib/links.ts')
const {shelve} = await import('../lib/notebooks.ts')
const {parseSearch} = await import('../lib/scope.ts')
await unregister()
after(() => window.happyDOM.close())

// A store that can hold its reads (a slow write) and fail its writes for chosen notes, before or after the note itself
// was stored, so a test can make a write that failed but may have landed.
class Store extends Map<string, unknown> {
  hold?: Promise<void>
  failing = new Set<string>()
  reads = new Map<string, number>()
  override get(k: string) {
    this.reads?.set(k, (this.reads.get(k) ?? 0) + 1)
    return (this.hold ? this.hold.then(() => super.get(k)) : super.get(k)) as unknown
  }
  override set(k: string, v: unknown) {
    if (this.failing?.has(k)) throw new Error(`test: ${k} not written`)
    return super.set(k, v)
  }
  override delete(k: string) {
    if (this.failing?.has(k)) throw new Error(`test: ${k} not deleted`)
    return super.delete(k)
  }
}

const doc = (id: string, title: string, trashed: string): NoteDoc => ({_id: id, _type: 'note', _rev: `r-${id}`, title, body: {blocks: []}, trashed})

function device(titles: string[]) {
  const d = newDevice('dev-trash-once')
  d.stores.notes = new Store()
  d.stores.rows = new Store()
  use(d)
  forgetJournal()
  titles.forEach((title, i) => {
    const id = title.toLowerCase()
    d.stores.notes.set(id, doc(id, title, `2026-12-0${9 - i}T10:00:00.000Z`))
    d.stores.rows.set(id, {id, rev: `r-${id}`})
  })
  return {d, notes: d.stores.notes as Store, rows: d.stores.rows as Store}
}
type Dev = ReturnType<typeof device>

function worldOf({d}: Dev): World {
  const all = [...Map.prototype.values.call(d.stores.notes)] as NoteDoc[]
  const lib = {...split(all.map((n) => toNote(n))), notebooks: []}
  return {lib, trash: newestTrashed(lib.trash), links: indexLinks(lib), shelf: shelve([]), prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []}
}

let show: (on: boolean) => void = () => {}

function Live({dev, pane}: {dev: Dev; pane?: boolean}) {
  const [w, setW] = useState(() => worldOf(dev))
  const [on, setOn] = useState(true)
  show = setOn
  useEffect(() => onChange(() => setW(worldOf(dev))), [dev])
  const s = parseSearch(useLocation().search)
  if (!on) return null
  const open = w.trash.find((n) => n.id === s.n)
  if (pane && open) return createElement(TrashedNote, {w, s, note: open, back: {to: {view: 'trash'}, go() {}}})
  return createElement(TrashList, {w, s, onMenu() {}})
}

const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

async function mount(t: {after: (fn: () => void | Promise<void>) => void}, dev: Dev, at = '/?view=trash', pane = false) {
  document.body.innerHTML = '<div id="root"></div>'
  const router = createRouter({routeTree: createRootRoute({validateSearch: parseSearch}), history: createMemoryHistory({initialEntries: [at]}), isServer: false})
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  await act(async () => root.render(createElement(RouterContextProvider, {router, children: createElement(Live, {dev, pane})})))
  t.after(() => act(() => root.unmount()))
  const q = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null
  const control = (id: string, name: string) => q(`[data-note-id="${id}"] [data-testid="${name}"]`)!
  const press = async (el: HTMLElement) => {
    el.focus()
    await act(async () => el.click())
    await settle()
  }
  const said = () => q('[data-testid="trash-said"]')?.textContent ?? null
  const heard = () => document.getElementById('heard')?.textContent ?? ''
  const where = () => ({...router.state.location.search}) as {view?: string; n?: string}
  const lines: string[] = []
  const seen = new window.MutationObserver((records) => {
    for (const r of records) for (const node of r.addedNodes) if (node.nodeName === 'SPAN') lines.push(node.textContent ?? '')
  })
  seen.observe(document.body, {childList: true, subtree: true})
  t.after(() => seen.disconnect())
  return {q, control, press, said, heard, where, router, lines}
}

// Hold every read of the notes store until release(), so the next Restore or Delete forever is still writing.
function hold(dev: Dev) {
  let release!: () => void
  dev.notes.hold = new Promise<void>((done) => (release = done))
  return async () => {
    dev.notes.hold = undefined
    release()
    await settle()
  }
}

const quiet = (t: {mock: {method: (o: object, k: string, f: () => void) => unknown}}) => t.mock.method(console, 'warn', () => {})

test('(a) a restore that failed after the note was stored does not say Couldn’t, and offers no Try again', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  quiet(t)
  const ui = await mount(t, dev)
  dev.rows.failing.add('alpha')
  await ui.press(ui.control('alpha', 'trash-restore'))
  assert.equal((dev.d.stores.notes.get('alpha') as NoteDoc).trashed, undefined, 'the note itself was restored')
  assert.equal(ui.said(), '“Alpha” is no longer in Trash.')
  assert.ok(!ui.q('[data-testid="trash-retry"]'))
})

test('(a) a delete forever that failed after the note was removed does not say Couldn’t', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  quiet(t)
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, dev)
  dev.rows.failing.add('alpha')
  await ui.press(ui.control('alpha', 'trash-forever'))
  assert.equal(Map.prototype.has.call(dev.notes, 'alpha'), false)
  assert.equal(ui.said(), '“Alpha” is no longer in Trash.')
  assert.ok(!ui.q('[data-testid="trash-retry"]'))
})

test('(a) a restore that failed with the note read back still in Trash says Couldn’t and offers Try again', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  quiet(t)
  const ui = await mount(t, dev)
  dev.notes.failing.add('alpha')
  await ui.press(ui.control('alpha', 'trash-restore'))
  assert.ok((dev.d.stores.notes.get('alpha') as NoteDoc).trashed)
  assert.equal(ui.said(), 'Couldn’t restore “Alpha” on this device.Try again')

  dev.notes.failing.clear()
  await ui.press(ui.q('[data-testid="trash-retry"]')!)
  assert.equal(ui.said(), 'Restored “Alpha”.')
})

test('(a) Empty Trash counts a note it could not read back as unsure, not as failed', async (t) => {
  const dev = device(['Alpha', 'Beta', 'Gamma'])
  quiet(t)
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, dev)
  dev.rows.failing.add('beta')
  dev.notes.failing.add('gamma')
  await ui.press(ui.q('[data-testid="trash-empty"]')!)
  assert.equal(ui.said(), 'Couldn’t delete 1 note on this device.Try again', 'Beta left Trash, so only Gamma is a failure')
})

test('(b) a restore that lands after the user opened another note does not pull them back', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev, '/?view=trash&n=alpha')
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  await act(() => void ui.router.navigate({to: '/', search: {view: 'trash', n: 'beta'}}))
  await settle()
  await release()
  assert.deepEqual(ui.where(), {view: 'trash', n: 'beta'})
  assert.equal(ui.said(), 'Restored “Alpha”.')
  assert.equal(ui.heard(), '')
})

test('(b) a delete forever that lands after the user moved on keeps where they are now', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, dev, '/?view=trash&n=alpha')
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-forever'))
  await act(() => void ui.router.navigate({to: '/', search: {view: 'trash', n: 'beta', q: 'harbour'}}))
  await settle()
  await release()
  assert.deepEqual(ui.where(), {view: 'trash', n: 'beta', q: 'harbour'})
})

test('(b) a restore of the note still open opens it and is heard once, from outside the closing Trash', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev, '/?view=trash&n=alpha', true)
  await ui.press(ui.q('[data-testid="trashed-restore"]')!)
  assert.deepEqual(ui.where(), {n: 'alpha'})
  assert.equal(ui.heard(), 'Restored “Alpha”.')
  assert.deepEqual(ui.lines.filter((l) => l === 'Restored “Alpha”.'), ['Restored “Alpha”.'])
})

test('(b) a restore of the open trashed note keeps a search typed while it wrote', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev, '/?n=alpha', true)
  const release = hold(dev)
  await ui.press(ui.q('[data-testid="trashed-restore"]')!)
  await act(() => void ui.router.navigate({to: '/', search: (prev: object) => ({...prev, q: 'harbour'})}))
  await settle()
  await release()
  assert.deepEqual(ui.where(), {n: 'alpha', q: 'harbour'})
  assert.equal(ui.heard(), 'Restored “Alpha”.')
})

test('(b) a restore of the open trashed note keeps a notebook and tag scope and leaves the Trash view', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev, '/?view=trash&n=alpha', true)
  const release = hold(dev)
  await ui.press(ui.q('[data-testid="trashed-restore"]')!)
  await act(() => void ui.router.navigate({to: '/', search: (prev: object) => ({...prev, nb: 'work', tag: 'ships'})}))
  await settle()
  await release()
  assert.deepEqual(ui.where(), {n: 'alpha', nb: 'work', tag: 'ships'})
})

test('(b) a delete that found the note already out of Trash drops only its own stale line, not another note’s', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  quiet(t)
  Object.assign(globalThis, {confirm: () => true})
  const ui = await mount(t, dev)
  dev.notes.failing.add('beta')
  await ui.press(ui.control('beta', 'trash-forever'))
  assert.equal(ui.said(), 'Couldn’t delete “Beta” on this device.Try again')

  dev.notes.failing.clear()
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-forever'))
  const {trashed: _, ...out} = Map.prototype.get.call(dev.notes, 'alpha') as NoteDoc
  Map.prototype.set.call(dev.notes, 'alpha', out)
  await release()
  assert.ok(Map.prototype.has.call(dev.notes, 'alpha'), 'restored elsewhere, so not deleted')
  assert.equal(ui.said(), 'Couldn’t delete “Beta” on this device.Try again')
})

test('(c) an answer that lands after the Trash view closed neither says nor navigates', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev, '/?view=trash&n=alpha')
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  await act(() => show(false))
  await release()
  assert.deepEqual(ui.where(), {view: 'trash', n: 'alpha'})
  assert.equal(ui.heard(), '')
  assert.deepEqual(ui.lines, [])
})

test('(d) pressing Restore twice while it writes restores once and says it once', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev)
  const release = hold(dev)
  const button = ui.control('alpha', 'trash-restore')
  dev.notes.reads.clear()
  await ui.press(button)
  await ui.press(button)
  await release()
  assert.equal(dev.notes.reads.get('alpha'), 1, 'one write read the note')
  assert.deepEqual(ui.lines, ['Restored “Alpha”.'])
})

test('(d) pressing Try again twice while Empty Trash retries deletes each note once and says once', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  quiet(t)
  const asked: string[] = []
  Object.assign(globalThis, {confirm: (q: string) => (asked.push(q), true)})
  const ui = await mount(t, dev)
  dev.notes.failing.add('beta')
  await ui.press(ui.q('[data-testid="trash-empty"]')!)
  assert.equal(asked.length, 1)
  assert.equal(ui.said(), 'Couldn’t delete 1 note on this device.Try again')

  dev.notes.failing.clear()
  dev.notes.reads.clear()
  ui.lines.length = 0
  const release = hold(dev)
  const retry = ui.q('[data-testid="trash-retry"]')!
  await ui.press(retry)
  await ui.press(retry)
  await ui.press(ui.q('[data-testid="trash-empty"]')!)
  assert.equal(asked.length, 1, 'Empty Trash asks nothing while the retry is still deleting')
  await release()
  await settle()
  assert.equal(dev.notes.reads.get('beta'), 1)
  assert.deepEqual(ui.lines, ['Deleted 1 note forever.'])
})

test('(d) Delete forever on a note already being restored asks nothing and writes nothing', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const asked: string[] = []
  Object.assign(globalThis, {confirm: (q: string) => (asked.push(q), true)})
  const ui = await mount(t, dev)
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  await ui.press(ui.control('alpha', 'trash-forever'))
  await release()
  assert.deepEqual(asked, [])
  assert.ok(Map.prototype.has.call(dev.notes, 'alpha'))
  assert.deepEqual(ui.lines, ['Restored “Alpha”.'])
})

test('(d) pressing Empty Trash again while it empties asks once and says once', async (t) => {
  const dev = device(['Alpha', 'Beta', 'Gamma'])
  const asked: string[] = []
  Object.assign(globalThis, {confirm: (q: string) => (asked.push(q), true)})
  const ui = await mount(t, dev)
  const release = hold(dev)
  const button = ui.q('[data-testid="trash-empty"]')!
  await ui.press(button)
  await ui.press(button)
  await release()
  await settle()
  assert.equal(asked.length, 1)
  assert.deepEqual(ui.lines.filter((l) => l !== 'Trash'), ['Deleted 3 notes forever.'])
})

test('(e) a restore that lands after the user moved focus out of Trash leaves focus where they put it', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev)
  const outside = document.createElement('button')
  outside.textContent = 'Elsewhere'
  document.body.append(outside)
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  await act(async () => outside.focus())
  await release()
  assert.ok(!ui.q('[data-note-id="alpha"]'))
  assert.ok(document.activeElement === outside, 'focus stays on the control outside Trash')
})

test('(e) a restore that lands after the user moved focus to another row leaves focus there', async (t) => {
  const dev = device(['Alpha', 'Beta', 'Gamma'])
  const ui = await mount(t, dev)
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  const elsewhere = ui.control('gamma', 'trash-open')
  await act(async () => elsewhere.focus())
  await release()
  assert.ok(!ui.q('[data-note-id="alpha"]'))
  assert.ok((document.activeElement as unknown) === elsewhere, 'focus stays on the row the user moved to')
})

test('(e) a restore that lands after focus left Trash to nothing and then went outside leaves focus outside', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev)
  const outside = document.createElement('button')
  outside.textContent = 'Elsewhere'
  document.body.append(outside)
  const release = hold(dev)
  const button = ui.control('alpha', 'trash-restore')
  await ui.press(button)
  await act(async () => button.blur())
  await act(async () => outside.focus())
  await release()
  assert.ok(!ui.q('[data-note-id="alpha"]'))
  assert.ok(document.activeElement === outside, 'focus was not lost, so it is not moved back into Trash')
})

test('(e) a restore that lands after focus went outside Trash and was then lost does not pull focus back into Trash', async (t) => {
  const dev = device(['Alpha', 'Beta'])
  const ui = await mount(t, dev)
  const outside = document.createElement('button')
  outside.textContent = 'Elsewhere'
  document.body.append(outside)
  const release = hold(dev)
  await ui.press(ui.control('alpha', 'trash-restore'))
  await act(async () => outside.focus())
  await act(async () => outside.remove())
  await release()
  assert.ok(!ui.q('[data-note-id="alpha"]'))
  assert.ok(!ui.q('section[aria-label="Trash"]')!.contains(document.activeElement as unknown as Node), 'the user left Trash, so its place is forgotten')
})

test('the empty Trash is not an empty list, and each row’s buttons are described by its note’s title', async (t) => {
  const dev = device(['Alpha'])
  const ui = await mount(t, dev)
  const restore = ui.control('alpha', 'trash-restore')
  const forever = ui.control('alpha', 'trash-forever')
  const describedBy = restore.getAttribute('aria-describedby')!
  assert.equal(document.getElementById(describedBy)?.textContent, 'Alpha')
  assert.equal(forever.getAttribute('aria-describedby'), describedBy)
  assert.equal(restore.textContent?.trim(), 'Restore', 'the name stays Restore')

  await ui.press(restore)
  assert.ok(!ui.q('[role="list"]'), 'no list role around the empty message')
  assert.equal(ui.q('[data-testid="trash-empty-state"]')!.textContent, 'Trash is empty. Notes you delete wait here until you restore them or delete them forever.')
})

