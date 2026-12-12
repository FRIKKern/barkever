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
  HTMLInputElement: window.HTMLInputElement,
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
const {TagEdit, tagLine} = await import('./Organize.tsx')
const {onChange} = await import('../replica/bus.ts')
const {forgetJournal} = await import('../replica/journal.ts')
const {toNote} = await import('../lib/note-docs.ts')
await unregister()
after(() => window.happyDOM.close())

type Device = ReturnType<typeof newDevice>
const ID = 'n1'

function device(tags: string[]): Device {
  const d = newDevice('dev-tags')
  use(d)
  forgetJournal()
  d.stores.notes.set(ID, {_id: ID, _type: 'note', _rev: 'r-1', title: 'Harbor plan', body: {blocks: []}, tags} satisfies NoteDoc)
  d.stores.rows.set(ID, {id: ID, rev: 'r-1'})
  return d
}

const stored = (d: Device) => d.stores.notes.get(ID) as NoteDoc
const world = (): World => ({tags: [['harbor', 3], ['design', 1]]}) as unknown as World

// The note the view is given follows the store on every change, or only when the test says so: the real list
// refetches after a write, so a second press can land before it catches up.
function Live({d, lag, gone}: {d: Device; lag: {on: boolean; refresh?: () => void}; gone: boolean}) {
  const read = () => toNote(stored(d))
  const [note, setNote] = useState(read)
  useEffect(() => {
    lag.refresh = () => setNote(read())
    return onChange(() => !lag.on && setNote(read()))
  }, [d])
  return gone ? createElement('p', null, 'Another note') : createElement('div', null, createElement('input', {'data-testid': 'title'}), createElement(TagEdit, {w: world(), note}))
}

const settle = () => act(() => new Promise((done) => setTimeout(done, 30)))

async function mount(t: {after: (fn: () => void) => void}, d: Device, lag = {on: false} as {on: boolean; refresh?: () => void}) {
  document.body.innerHTML = '<div id="root"></div>'
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  const render = (gone: boolean) => root.render(createElement(RouterContextProvider, {router, children: createElement(Live, {d, lag, gone})}))
  await act(async () => render(false))
  t.after(() => act(() => root.unmount()))
  const q = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null
  const untag = (tag: string) => q(`[data-testid="untag"][data-tag="${tag}"]`)!
  const input = () => q('[data-testid="tag-add"]') as unknown as HTMLInputElement
  const heard: string[] = []
  const region = document.getElementById('heard')!
  new window.MutationObserver(() => region.textContent && heard.push(region.textContent)).observe(region, {childList: true})
  const key = async (el: HTMLElement, k: string) => {
    el.focus()
    await act(async () => void el.dispatchEvent(new window.KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}) as unknown as Event))
    await settle()
  }
  const type = async (text: string) => {
    const box = input()
    box.focus()
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      set.call(box, text)
      box.dispatchEvent(new window.Event('input', {bubbles: true}) as unknown as Event)
    })
  }
  const focused = () => {
    const el = document.activeElement as unknown as HTMLElement | null
    if (!el || el === (document.body as unknown as HTMLElement)) return 'nothing'
    return [el.dataset.testid, el.dataset.tag].filter(Boolean).join(' ')
  }
  const chips = () => [...document.querySelectorAll('[data-testid="note-tag"]')].map((c) => c.textContent!.replace('×', ''))
  const leave = () => render(true)
  return {q, untag, input, key, type, focused, chips, heard, leave}
}

test('Delete on a tag’s Remove removes it, says so once, and keeps focus on the next tag, then the one before, then Add tag', async (t) => {
  const d = device(['harbor', 'design', 'p3'])
  const ui = await mount(t, d)
  const group = ui.q('[data-testid="tags"]')!
  assert.equal(group.getAttribute('role'), 'group')
  assert.equal(group.getAttribute('aria-label'), 'Tags')

  await ui.key(ui.untag('design'), 'Delete')
  assert.deepEqual(stored(d).tags, ['harbor', 'p3'])
  assert.deepEqual(ui.chips(), ['#harbor', '#p3'])
  assert.equal(ui.focused(), 'untag p3')
  assert.deepEqual(ui.heard, ['Removed #design.'])

  await ui.key(ui.untag('p3'), 'Backspace')
  assert.equal(ui.focused(), 'untag harbor')
  await act(async () => ui.untag('harbor').click())
  await settle()
  assert.deepEqual(stored(d).tags, [])
  assert.equal(ui.focused(), 'tag-add')
  assert.deepEqual(ui.heard, ['Removed #design.', 'Removed #p3.', 'Removed #harbor.'])
})

test('Backspace in an empty Add tag box goes to the last tag’s Remove and removes nothing; the box says how', async (t) => {
  const d = device(['harbor', 'design'])
  const ui = await mount(t, d)
  const hint = document.getElementById(ui.input().getAttribute('aria-describedby')!)
  assert.match(hint!.textContent!, /Backspace in an empty box goes to the last tag/)

  await ui.key(ui.input(), 'Backspace')
  assert.deepEqual(stored(d).tags, ['harbor', 'design'])
  assert.equal(ui.focused(), 'untag design')
  assert.deepEqual(ui.heard, [])
})

test('Enter adds a typed tag once in the known spelling and says it; an existing tag is said, not added again', async (t) => {
  const d = device(['design'])
  const ui = await mount(t, d)
  const before = d.stores.outbox.size

  await ui.type('#Harbor')
  await ui.key(ui.input(), 'Enter')
  await act(async () => ui.input().blur())
  await settle()
  assert.deepEqual(stored(d).tags, ['design', 'harbor'])
  assert.equal(d.stores.outbox.size, before + 1)
  assert.equal(ui.input().value, '')
  assert.deepEqual(ui.heard, ['Added #harbor.'])

  await ui.type('DESIGN')
  await ui.key(ui.input(), 'Enter')
  assert.deepEqual(stored(d).tags, ['design', 'harbor'])
  assert.deepEqual(ui.heard, ['Added #harbor.', '#design is already on this note.'])
})

test('(b) two removes before the list catches up both land, and neither reads as a clash with yourself', async (t) => {
  const d = device(['harbor', 'design', 'p3'])
  const lag = {on: true} as {on: boolean; refresh?: () => void}
  const ui = await mount(t, d, lag)

  await act(async () => ui.untag('design').click())
  await settle()
  await act(async () => ui.untag('p3').click())
  await settle()
  assert.deepEqual(stored(d).tags, ['harbor'])
  assert.equal(stored(d).conflicts?.length ?? 0, 0)
  assert.deepEqual(ui.heard, ['Removed #design.', 'Removed #p3.'])

  await act(async () => lag.refresh!())
  assert.deepEqual(ui.chips(), ['#harbor'])
})

test('(d) a double press on one Remove writes once and says it once', async (t) => {
  const d = device(['harbor', 'design'])
  const ui = await mount(t, d, {on: true})
  const btn = ui.untag('design')
  await act(async () => {
    btn.click()
    btn.click()
  })
  await settle()
  assert.deepEqual(stored(d).tags, ['harbor'])
  assert.equal((d.stores.outbox.get(ID) as {v: number}).v, 1)
  assert.deepEqual(ui.heard, ['Removed #design.'])
})

test('(a) a remove this device could not write says so with Try again, keeps the tag and focus, and the next press builds on what is stored', async (t) => {
  const d = device(['harbor', 'design'])
  const ui = await mount(t, d)
  t.mock.method(console, 'warn', () => {})

  use(undefined as never)
  await ui.key(ui.untag('design'), 'Delete')
  use(d)
  assert.deepEqual(ui.heard, [tagLine({remove: 'design'}, 'design', 'failed')])
  assert.equal(ui.heard[0], 'Couldn’t remove #design on this device.')
  assert.deepEqual(stored(d).tags, ['harbor', 'design'])
  assert.deepEqual(ui.chips(), ['#harbor', '#design'])
  assert.equal(ui.focused(), 'untag design')
  assert.match(ui.q('[data-testid="tag-failed"]')!.textContent!, /^Couldn’t remove #design on this device\.Try again$/)

  await ui.key(ui.untag('harbor'), 'Delete')
  assert.deepEqual(stored(d).tags, ['design'])
  assert.equal(stored(d).conflicts?.length ?? 0, 0)
  assert.equal(ui.q('[data-testid="tag-failed"]'), null)
})

test('(a) Try again removes once, drops the line, and lands focus on Add tag', async (t) => {
  const d = device(['design'])
  const ui = await mount(t, d)
  t.mock.method(console, 'warn', () => {})

  use(undefined as never)
  await ui.key(ui.untag('design'), 'Delete')
  use(d)
  const retry = ui.q('[data-testid="tag-retry"]')!
  retry.focus()
  await act(async () => retry.click())
  await settle()
  assert.deepEqual(stored(d).tags, [])
  assert.equal(ui.q('[data-testid="tag-failed"]'), null)
  assert.equal(ui.focused(), 'tag-add')
  assert.deepEqual(ui.heard, ['Couldn’t remove #design on this device.', 'Removed #design.'])
})

test('(e) a remove that lands after you moved on does not pull focus back', async (t) => {
  const d = device(['harbor', 'design'])
  const ui = await mount(t, d)
  const title = ui.q('[data-testid="title"]')!
  await act(async () => {
    ui.untag('design').focus()
    ui.untag('design').click()
    title.focus()
  })
  await settle()
  assert.deepEqual(stored(d).tags, ['harbor'])
  assert.equal(ui.focused(), 'title')
})

test('(c) a tag write that lands after the note was left says nothing and moves no focus', async (t) => {
  const d = device(['harbor', 'design'])
  const ui = await mount(t, d)
  const btn = ui.untag('design')
  btn.focus()
  await act(async () => {
    btn.click()
    ui.leave()
  })
  await settle()
  assert.deepEqual(stored(d).tags, ['harbor'])
  assert.deepEqual(ui.heard, [])
  assert.equal(ui.focused(), 'nothing')
})
