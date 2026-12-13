import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {Window, type HTMLInputElement} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import type {Pick} from '../lib/palette.ts'
import type {World} from './world.ts'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS, getSelection: dom.getSelection.bind(dom),
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {createRoot} = await import('react-dom/client')
const unregister = register()
const {Palette} = await import('./Palette.tsx')
await unregister()

const note = (title: string): Note => ({
  id: title.toLowerCase(), title, notebook: null, tags: [], blocks: [], links: [], updatedAt: '2026-10-01', rev: '', conflicts: [], gen: 0,
})
const lib = {notes: ['Orchard', 'Harbor', 'Harbor lights'].map(note), notebooks: [], trash: []}
const w: World = {
  lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {recents: [], shortcuts: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}

async function openPalette(t: TestContext) {
  const picked: Pick[] = []
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(createElement(Palette, {w, s: {}, canNew: true, onPick: (p: Pick) => void picked.push(p), onClose() {}})))
  const input = document.querySelector<HTMLInputElement>('[data-testid="palette-input"]')!
  const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')!.set!
  const type = (value: string) => act(() => {
    setValue.call(input, value)
    input.dispatchEvent(new dom.Event('input', {bubbles: true}))
  })
  const press = async (key: string) => {
    const e = new dom.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})
    await act(() => void input.dispatchEvent(e))
    return e
  }
  const options = () => [...document.querySelectorAll('[role="option"]')]
  const active = () => {
    const id = input.getAttribute('aria-activedescendant')
    return id ? document.getElementById(id) : null
  }
  return {input, type, press, options, active, picked}
}

test('a query that matches nothing says so, offers no dead-end search, and arrows and Enter do nothing', async (t) => {
  const {input, type, press, options, picked} = await openPalette(t)
  await type('xyzzy')
  const empty = document.querySelector('[data-testid="palette-empty"]')
  assert.equal(empty?.textContent, 'Nothing matches “xyzzy”.')
  assert.deepEqual(options(), [], 'no “Search all notes” row that opens an empty list')
  assert.equal(input.getAttribute('aria-expanded'), 'false')
  assert.equal(input.getAttribute('aria-activedescendant'), null)
  await press('ArrowDown')
  await press('ArrowUp')
  const enter = await press('Enter')
  assert.ok(enter.defaultPrevented, 'Enter on nothing stays in the palette')
  assert.equal(picked.length, 0)

  await type('orchard')
  assert.equal(document.querySelector('[data-testid="palette-empty"]'), null)
  assert.equal(input.getAttribute('aria-expanded'), 'true')
  await press('Enter')
  assert.deepEqual(picked.map((p) => p.key), ['note:orchard'], 'arrows on an empty list did not break Enter for the next query')
})

test('the active option id follows the pick, so a screen reader hears the new top result', async (t) => {
  const {input, type, active} = await openPalette(t)
  await type('orchard')
  const first = input.getAttribute('aria-activedescendant')
  assert.match(active()?.textContent ?? '', /Orchard/)
  await type('harbor')
  assert.notEqual(input.getAttribute('aria-activedescendant'), first)
  assert.match(active()?.textContent ?? '', /Harbor/)
})

test('a pause in typing announces how many results there are, or that nothing matches', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {type} = await openPalette(t)
  const regions = [...document.querySelectorAll('[role="status"]')]
  assert.equal(regions.length, 2)
  assert.ok(regions.every((r) => r.getAttribute('aria-atomic') === 'true'))
  const said = () => regions.map((r) => r.textContent).filter(Boolean)
  const wait = (ms: number) => act(() => t.mock.timers.tick(ms))
  await wait(500)
  assert.deepEqual(said(), [], 'opening the palette is not announced over the dialog name')

  await type('harbor')
  await wait(299)
  assert.deepEqual(said(), [])
  await wait(1)
  assert.deepEqual(said(), ['3 results for “harbor”.'])

  await type('xyzzy')
  await wait(300)
  assert.deepEqual(said(), ['Nothing matches “xyzzy”.'])

  await type('xyzzyq')
  await type('xyzzy')
  await wait(300)
  assert.deepEqual(said(), ['Nothing matches “xyzzy”.'])
  assert.ok(regions.every((r) => r.isConnected), 'both live regions stay mounted')

  await type('')
  await wait(300)
  assert.deepEqual(said(), [])
})

test('the search-all row says how many notes it opens', async (t) => {
  const {type, options} = await openPalette(t)
  await type('harbor')
  const all = options().find((o) => o.getAttribute('data-key') === 'search')
  assert.match(all?.textContent ?? '', /Search all notes for “harbor”.*2 notes/)
})
