import assert from 'node:assert/strict'
import {after, afterEach, test} from 'node:test'
import {createElement} from 'react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import type {Search} from '../lib/scope.ts'
import type {Writer} from './markdown-files.ts'
import type {World} from './world.ts'

process.env.NODE_ENV = 'test'
const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const {ImportLine, ListFiles} = await import('./ListFiles.tsx')
const {exportNotebook, useImport} = await import('./markdown-files.ts')
await unregister()

const note = (id: string, notebook: string | null): Note => ({id, title: id, notebook, tags: [], blocks: [], links: [], updatedAt: '2026-11-01T09:00:00.000Z', rev: '', conflicts: [], gen: 0})
const world = (notebooks: {id: string; name: string; parent: null}[], notes: Note[] = []): World => {
  const lib = {notes, notebooks, trash: []}
  return {lib, links: indexLinks(lib), shelf: shelve(notebooks), trash: [], prefs: {recents: [], shortcuts: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []}
}
const WORK = [{id: 'work', name: 'Work', parent: null}, {id: 'empty', name: 'Empty', parent: null}]
const s: Search = {nb: 'work'}

const md = (name: string, text = `# ${name}\n\nBody of ${name}`) => new File([text], name, {type: 'text/markdown'})
const quota = () => Object.assign(new Error('The quota has been exceeded.'), {name: 'QuotaExceededError'})
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))
const later = () => {
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  return {gate, open}
}

function fakes(over: Partial<Writer> = {}) {
  const refreshed: string[][] = []
  const write: Writer = {create: async () => {}, title: async () => undefined, body: async () => undefined, refresh: async (ids) => void refreshed.push(ids), ...over}
  return {write, refreshed}
}

const mounted: {unmount: () => void}[] = []
afterEach(async () => {
  for (const m of mounted.splice(0)) m.unmount()
  const h = mount(world(WORK), fakes().write)
  await act(async () => h.io().clear())
  await act(async () => h.io().clearExport())
  h.unmount()
  mounted.splice(0)
  document.body.innerHTML = ''
})

function mount(w: World, write: Writer, nb = 'work') {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const qc = new QueryClient()
  const seen: {io?: ReturnType<typeof useImport>; renders: number} = {renders: 0}
  function Harness() {
    const io = useImport(w, {...s, nb}, write)
    seen.io = io
    seen.renders++
    return createElement('section', null, createElement('input', {'data-testid': 'search'}), createElement(ListFiles, {w, nb, io}), createElement(ImportLine, {io}))
  }
  act(() => root.render(createElement(QueryClientProvider, {client: qc}, createElement(Harness))))
  const m = {
    io: () => seen.io!,
    renders: () => seen.renders,
    line: () => host.querySelector('[data-testid="import-line"] [role="status"] > span')?.textContent ?? null,
    files: () => [...host.querySelectorAll('[data-testid="import-file"]')].map((li) => li.textContent),
    q: (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    host,
    unmount: () => act(() => root.unmount()),
  }
  mounted.push(m)
  return m
}

test('(a) a note made before its text failed to save says it came in and that its text may not have saved, never that it was skipped', async () => {
  const {write, refreshed} = fakes({body: () => Promise.reject(quota())})
  const m = mount(world(WORK), write)
  await act(async () => m.io().start([md('plan.md')]))
  await settle()
  assert.equal(m.line(), 'Imported 1 note.')
  assert.deepEqual(m.files(), ['plan.md came in, but some of its text may not have saved yet: this device is out of storage space. Open it to check.'])
  assert.doesNotMatch(m.host.textContent!, /skipped|quota has been exceeded/i)
  assert.equal(refreshed.flat().length, 1)
})

test('(a) a list that fails to refresh after notes landed never turns the answer into “Import stopped”', async () => {
  const {write} = fakes({refresh: () => Promise.reject(new Error('IDBDatabase closed'))})
  const m = mount(world(WORK), write)
  await act(async () => m.io().start([md('a.md'), md('b.md')]))
  await settle()
  assert.equal(m.line(), 'Imported 2 notes.')
  assert.doesNotMatch(m.host.textContent!, /stopped|IDBDatabase/)
})

test('a note that could not be made names the cause in plain words, never the raw error', async () => {
  const {write} = fakes({create: () => Promise.reject(new Error("Failed to execute 'put' on 'IDBObjectStore'"))})
  const m = mount(world(WORK), write)
  await act(async () => m.io().start([md('a.md')]))
  await settle()
  assert.equal(m.line(), '1 file not imported.')
  assert.deepEqual(m.files(), ['a.md was not imported: this device could not save it.'])
  assert.doesNotMatch(m.host.textContent!, /IDBObjectStore|Failed to execute/)
})

test('(d) every file that did not come in gets its own line with its own reason', async () => {
  const unreadable = Object.assign(md('moved.md'), {arrayBuffer: () => Promise.reject(new Error('NotReadableError'))})
  const m = mount(world(WORK), fakes().write)
  await act(async () => m.io().start([md('ok.md'), new File(['x'], 'photo.png'), new File(['x'.repeat(300 * 1024)], 'big.md'), new File([new Uint8Array([0xff, 0xfe, 0x48, 0])], 'wide.txt'), unreadable]))
  await settle()
  assert.equal(m.line(), 'Imported 1 note; 4 files not imported.')
  assert.deepEqual(m.files(), [
    'photo.png was not imported: only .md, .markdown and .txt files can be imported.',
    'big.md was not imported: it is larger than 256 KB, the most one note can hold.',
    'wide.txt was not imported: it is not UTF-8 text; save it as UTF-8 and import it again.',
    'moved.md was not imported: it could not be opened; it may have moved or changed after you picked it.',
  ])
})

test('(b) an older import that finishes last adds to the newer answer and never replaces it', async () => {
  const slow = later()
  let made = 0
  const {write} = fakes({create: async () => (++made === 1 ? slow.gate : undefined)})
  const m = mount(world(WORK), write)
  await act(async () => m.io().start([md('first.md')]))
  await act(async () => m.io().start([md('second.md'), md('third.md')]))
  await settle()
  assert.equal(m.line(), 'Importing 1 file… Imported 2 notes.')
  assert.equal(m.q('import-line')!.querySelector('button'), null)
  slow.open()
  await settle()
  assert.equal(m.line(), 'Imported 3 notes.')
})

test('(c) a list that closes mid-import is not written to, and the answer is there when the list comes back', async () => {
  const slow = later()
  const {write} = fakes({create: () => slow.gate})
  const gone = mount(world(WORK), write)
  await act(async () => gone.io().start([md('a.md')]))
  const renders = gone.renders()
  gone.unmount()
  slow.open()
  await settle()
  assert.equal(gone.renders(), renders)
  assert.equal(gone.host.childElementCount, 0)
  const back = mount(world(WORK), write)
  assert.equal(back.line(), 'Imported 1 note.')
})

test('(e) focus stays where you moved it while an import ran; Dismiss puts it on Import Markdown', async () => {
  const slow = later()
  const {write} = fakes({create: () => slow.gate})
  const m = mount(world(WORK), write)
  m.q('import-markdown')!.focus()
  await act(async () => m.io().start([md('a.md')]))
  m.q('search')!.focus()
  slow.open()
  await settle()
  assert.equal(document.activeElement, m.q('search'))
  const dismiss = m.q('import-line')!.querySelector<HTMLButtonElement>('button')!
  assert.equal(dismiss.getAttribute('aria-label'), 'Dismiss import message')
  dismiss.focus()
  await act(async () => dismiss.click())
  assert.equal(m.q('import-line'), null)
  assert.equal(document.activeElement, m.q('import-markdown'))
})

test('a new account with no notebook is told to make one, and nothing is written', async () => {
  let wrote = 0
  const {write} = fakes({create: async () => void wrote++})
  const m = mount(world([]), write)
  await act(async () => m.io().start([md('a.md')]))
  await settle()
  assert.equal(m.line(), 'Make a notebook first, then import.')
  assert.equal(wrote, 0)
})

test('(d) exporting an empty notebook says so in its own line, apart from the import line', async () => {
  const {write} = fakes({body: () => Promise.reject(quota())})
  const m = mount(world(WORK), write, 'empty')
  assert.deepEqual([...m.host.querySelectorAll('[role="status"]')].map((r) => r.textContent), ['', ''])
  await act(async () => m.io().start([md('a.md')]))
  await settle()
  await act(async () => m.q('export-notebook')!.click())
  assert.equal(m.q('export-line')!.textContent, 'Empty has no notes yet, so there is nothing to export.×')
  assert.equal(m.q('import-line')!.querySelectorAll('[role="status"]').length, 1)
  assert.equal(m.host.querySelectorAll('[role="status"]').length, 2)
  const dismiss = m.q('export-line')!.querySelector('button')!
  assert.equal(dismiss.getAttribute('aria-label'), 'Dismiss export message')
  dismiss.focus()
  await act(async () => dismiss.click())
  assert.equal(m.q('export-line'), null)
  assert.notEqual(m.q('import-line'), null)
  assert.equal(document.activeElement, m.q('export-notebook'))
})

test('the import and export regions are mounted, empty and quiet when idle, and each says its answer once when used', async () => {
  const m = mount(world(WORK), fakes().write, 'empty')
  const regions = () => [...m.host.querySelectorAll('[role="status"]')]
  const [importer, exporter] = regions()
  assert.equal(regions().length, 2)
  assert.deepEqual(regions().map((r) => r.textContent), ['', ''])
  assert.ok(regions().every((r) => r.getAttribute('aria-live') === null), 'role="status" stays polite; nothing is assertive')
  const said = new Map<Node, string[]>([[importer, []], [exporter, []]])
  const Observer = win.MutationObserver as unknown as typeof MutationObserver
  const observer = new Observer((records) => {
    for (const {target} of records) for (const [region, lines] of said) if (region.contains(target)) lines.push(region.textContent ?? '')
  })
  for (const region of said.keys()) observer.observe(region, {childList: true, characterData: true, subtree: true})
  const heard = async () => (await settle(), [...said.values()].map((lines) => lines.filter(Boolean)))
  try {
    await settle()
    assert.deepEqual(await heard(), [[], []], 'idle regions say nothing')

    await act(async () => m.io().start([md('a.md')]))
    const afterImport = await heard()
    assert.deepEqual(afterImport[0].filter((line) => line !== 'Importing 1 file…'), ['Imported 1 note.'], 'the import answer is said once, after any progress line')
    assert.deepEqual(afterImport[1], [], 'an import does not touch the export region')
    const importSaid = said.get(importer)!.length

    await act(async () => m.q('export-notebook')!.click())
    const afterExport = await heard()
    assert.deepEqual(afterExport[1], ['Empty has no notes yet, so there is nothing to export.'])
    assert.equal(said.get(importer)!.length, importSaid, 'an export does not repeat the import answer')
    assert.ok(regions().every((r, i) => r === [importer, exporter][i]), 'both regions stay the same nodes')
  } finally {
    observer.disconnect()
  }
})

test('an export that cannot be made says why, and a notebook with notes downloads one zip', () => {
  const w = world(WORK, [note('n1', 'work'), note('n2', 'work')])
  const saved: string[] = []
  assert.equal(exportNotebook('work', w, (name) => void saved.push(name)), null)
  assert.deepEqual(saved, ['Work.zip'])
  assert.equal(exportNotebook('work', w, () => { throw new RangeError('Invalid array length') }), 'Couldn’t export Work: it is too big for one file here, so export the notebooks inside it one at a time.')
  assert.equal(exportNotebook('work', w, () => { throw new TypeError('URL.createObjectURL is not a function') }), 'Couldn’t export Work: this browser would not make the file. Try again.')
})
