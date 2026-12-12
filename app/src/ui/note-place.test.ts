import assert from 'node:assert/strict'
import {after, beforeEach, test} from 'node:test'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'

const window = new Window({url: 'https://barkever.test/'})
const {document} = window
const observers = new Set<FakeResize>()
class FakeResize {
  watched = 0
  run: () => void
  constructor(run: () => void) {
    this.run = run
    observers.add(this)
  }
  observe() {
    this.watched++
  }
  disconnect() {
    observers.delete(this)
  }
  fire() {
    this.run()
  }
}
// What the browser does after a layout change: every live ResizeObserver hears it.
const resize = () => [...observers].forEach((o) => o.fire())
Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  MutationObserver: window.MutationObserver,
  ResizeObserver: FakeResize,
  getComputedStyle: window.getComputedStyle.bind(window),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const unregister = register()
const {byApp, keepPlace, placeOf, remember, forgetPlaces, useNotePlace} = await import('./note-place.ts')
const {act, createElement, useEffect, useRef} = await import('react')
const {createRoot} = await import('react-dom/client')
await unregister()
after(() => window.happyDOM.close())

const VIEW = 500
// A scrollport that clamps like a browser: scrollTop never passes content height minus view height, and reads 0 once detached.
function page(height: number, phone = false) {
  document.body.innerHTML = `<div class="app"><input class="search"><main class="editor"><div class="ed-scroll"${phone ? ' style="overflow-y: visible"' : ''}><article class="doc"><textarea class="doc-title"></textarea><div class="doc-body"><div class="blocks"></div></div></article></div></main></div>`
  const editor = document.querySelector('main.editor') as unknown as HTMLElement
  const port = (phone ? document.querySelector('.app') : document.querySelector('.ed-scroll')) as unknown as HTMLElement
  const body = document.querySelector('.doc-body') as unknown as HTMLElement
  const title = document.querySelector('.doc-title') as unknown as HTMLTextAreaElement
  const search = document.querySelector('.search') as unknown as HTMLInputElement
  const view = {height, top: 0, writes: 0}
  Object.defineProperty(port, 'scrollTop', {
    configurable: true,
    get: () => (port.isConnected ? view.top : 0),
    set: (top: number) => {
      view.writes++
      view.top = Math.max(0, Math.min(top, view.height - VIEW))
    },
  })
  const goLive = async () => {
    body.classList.add('live')
    await new Promise((r) => setTimeout(r, 0))
  }
  const wheel = (to: number) => {
    editor.querySelector('article')!.dispatchEvent(new window.WheelEvent('wheel', {bubbles: true, deltaY: to - view.top}) as unknown as Event)
    view.top = to
  }
  return {editor, port, body, title, search, view, goLive, wheel}
}

beforeEach(() => {
  forgetPlaces()
  observers.clear()
})

test('a long note opens where you left it', async () => {
  remember('long', 800)
  const p = page(3000)
  const kept = keepPlace(p.editor, 'long', true)
  assert.equal(p.view.top, 800)
  await p.goLive()
  assert.equal(p.view.top, 800)
  kept.stop()
})

test('a note you scrolled is kept at the place you left it, and a short note is forgotten at the top', () => {
  const p = page(3000)
  const kept = keepPlace(p.editor, 'long', true)
  p.wheel(1200)
  kept.stop()
  assert.equal(placeOf('long'), 1200)

  const q = page(3000)
  const back = keepPlace(q.editor, 'long', true)
  assert.equal(q.view.top, 1200)
  q.wheel(0)
  back.stop()
  assert.equal(placeOf('long'), undefined)
})

test('(a) a place that may not have landed is not taken as the new place: the page was still short when you left', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  assert.equal(p.view.top, 500, 'clamped: the read-only copy is shorter than the place')
  kept.stop()
  assert.equal(placeOf('long'), 800, 'the clamped 500 is not your place')
})

test('(a) the place lands once the page grows, and only counts as landed once the editor is live', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  p.view.height = 3000
  resize()
  assert.equal(p.view.top, 800)
  p.view.height = 600
  resize()
  assert.equal(p.view.top, 100, 'the swap to the live editor shrinks the page for a moment')
  p.view.height = 3000
  await p.goLive()
  assert.equal(p.view.top, 800, 'still put back after the swap')
  kept.stop()
})

test('(b) a late swap to the live editor does not overwrite where you scrolled meanwhile', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  p.wheel(100)
  p.view.height = 3000
  await p.goLive()
  resize()
  assert.equal(p.view.top, 100)
  kept.stop()
  assert.equal(placeOf('long'), 100)
})

test('(b) a key pressed in the note counts as yours too', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  p.title.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'PageDown', bubbles: true}) as unknown as Event)
  p.view.top = 0
  p.view.height = 3000
  resize()
  assert.equal(p.view.top, 0)
  kept.stop()
})

test('(b) a key or press outside the note does not stop the place from landing', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  p.search.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}) as unknown as Event)
  p.view.height = 3000
  await p.goLive()
  assert.equal(p.view.top, 800)
  kept.stop()
  assert.equal(placeOf('long'), 800)
})

test('(c) a note you left writes no scroll when its editor finishes loading afterwards', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  kept.stop()
  const writes = p.view.writes
  p.view.height = 3000
  await p.goLive()
  resize()
  assert.equal(p.view.writes, writes)
  assert.equal(p.view.top, 500)
})

test('(c) leaving twice writes the place once', () => {
  const p = page(3000)
  const kept = keepPlace(p.editor, 'long', true)
  p.wheel(900)
  kept.stop()
  remember('long', 50)
  kept.stop()
  assert.equal(placeOf('long'), 50)
})

test('(d) the place is put back once: a later change in height (a remote edit) does not pull you back', async () => {
  remember('long', 800)
  const p = page(3000)
  const kept = keepPlace(p.editor, 'long', true)
  await p.goLive()
  assert.equal(p.view.top, 800)
  p.view.top = 830
  resize()
  assert.equal(p.view.top, 830)
  kept.stop()
})

test('(e) focus moved into the note while it loads: the late swap neither scrolls away from it nor moves it', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  p.view.top = 0
  p.title.focus()
  p.title.dispatchEvent(new window.FocusEvent('focusin', {bubbles: true}) as unknown as Event)
  p.view.height = 3000
  await p.goLive()
  resize()
  assert.equal(p.view.top, 0)
  assert.equal(document.activeElement, p.title)
  kept.stop()
})

test('a keyboard open that puts the caret in the title keeps the old place for next time', async () => {
  remember('long', 800)
  const p = page(3000)
  const kept = keepPlace(p.editor, 'long', false)
  byApp(() => p.title.focus())
  assert.equal(document.activeElement, p.title, 'the focus really happened, and fired focusin on the note')
  assert.equal(p.view.top, 0)
  kept.stop()
  assert.equal(placeOf('long'), 800)
})

test('the title focus that arrives a frame late (Go to) cancels the place', async () => {
  remember('long', 800)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  kept.cancel()
  p.view.top = 0
  p.view.height = 3000
  await p.goLive()
  assert.equal(p.view.top, 0)
  kept.stop()
})

test('on a phone the whole app scrolls, and that is the place kept', async () => {
  remember('long', 800)
  const p = page(3000, true)
  const kept = keepPlace(p.editor, 'long', true)
  assert.equal(p.view.top, 800)
  p.wheel(1400)
  kept.stop()
  assert.equal(placeOf('long'), 1400)
})

test('only the last 100 notes keep a place', () => {
  for (let i = 0; i < 101; i++) remember(`n${i}`, 10 + i)
  assert.equal(placeOf('n0'), undefined)
  assert.equal(placeOf('n1'), 11)
  remember('n1', 12)
  remember('n101', 1)
  assert.equal(placeOf('n1'), 12, 'touching a place keeps it fresh')
  assert.equal(placeOf('n2'), undefined)
})

test('switching notes in React: the old place is read while the old note is still on the page, the new one put back before paint', async () => {
  document.body.innerHTML = '<div class="app"><div id="root"></div></div>'
  const tops = new WeakMap<object, number>()
  const proto = window.HTMLElement.prototype
  const before = Object.getOwnPropertyDescriptor(proto, 'scrollTop')
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return this.isConnected ? (tops.get(this) ?? 0) : 0
    },
    set(this: HTMLElement, v: number) {
      tops.set(this, Math.max(0, Math.min(v, 2500)))
    },
  })
  after(() => before && Object.defineProperty(proto, 'scrollTop', before))
  function Note({id}: {id: string}) {
    const main = useRef<HTMLElement>(null)
    useNotePlace(main, id, true)
    return createElement('main', {ref: main, className: 'editor'}, createElement('div', {className: 'ed-scroll'}, createElement('article', {className: 'doc'}, createElement('div', {className: 'doc-body'}))))
  }
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  const port = () => document.querySelector('.ed-scroll') as unknown as HTMLElement
  const show = (id: string) => act(async () => root.render(createElement(Note, {key: id, id})))
  await show('a')
  assert.equal(port().scrollTop, 0)
  const article = document.querySelector('article') as unknown as HTMLElement
  article.dispatchEvent(new window.WheelEvent('wheel', {bubbles: true}) as unknown as Event)
  port().scrollTop = 900
  await show('b')
  assert.equal(placeOf('a'), 900, 'read before the old note left the page')
  assert.equal(port().scrollTop, 0, 'b has no place yet')
  await show('a')
  assert.equal(port().scrollTop, 900)
  await act(async () => root.unmount())
})

// The Editor's own shape: the place in a layout effect, the app's title focus in a passive effect after it, real focus events.
function reactPage() {
  document.body.innerHTML = '<div class="app"><input class="search"><div id="root"></div></div>'
  const tops = new WeakMap<object, number>()
  const proto = window.HTMLElement.prototype
  const before = Object.getOwnPropertyDescriptor(proto, 'scrollTop')
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return this.isConnected ? (tops.get(this) ?? 0) : 0
    },
    set(this: HTMLElement, v: number) {
      tops.set(this, Math.max(0, Math.min(v, 2500)))
    },
  })
  type Props = {id: string; focusTitle?: boolean}
  function Note({id, focusTitle}: Props) {
    const main = useRef<HTMLElement>(null)
    const title = useRef<HTMLTextAreaElement>(null)
    useNotePlace(main, id, !focusTitle)
    useEffect(() => void (focusTitle && byApp(() => title.current?.focus())), [focusTitle])
    return createElement(
      'main',
      {ref: main, className: 'editor'},
      createElement('div', {className: 'ed-scroll'}, createElement('article', {className: 'doc'}, createElement('textarea', {ref: title, className: 'doc-title'}), createElement('div', {className: 'doc-body live'}, createElement('div', {className: 'blocks', tabIndex: 0})))),
    )
  }
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  const port = () => document.querySelector('.ed-scroll') as unknown as HTMLElement
  const show = (props: Props) => act(async () => root.render(createElement(Note, {key: props.id, ...props})))
  const close = async () => {
    await act(async () => root.unmount())
    if (before) Object.defineProperty(proto, 'scrollTop', before)
  }
  return {port, show, close, title: () => document.querySelector('.doc-title') as unknown as HTMLTextAreaElement, blocks: () => document.querySelector('.blocks') as unknown as HTMLElement}
}

test('React: a keyboard open puts the caret in the title, and leaving keeps the old place', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  assert.equal(document.activeElement, r.title(), 'the title focus fired focusin inside the note')
  assert.equal(r.port().scrollTop, 0, 'a keyboard open is at the top')
  await r.show({id: 'b'})
  assert.equal(placeOf('a'), 900)
  await r.close()
})

test('React: a Go to open (the title focus a frame late) and leaving keeps the old place', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a'})
  assert.equal(r.port().scrollTop, 900, 'put back before Go to reaches the title')
  await r.show({id: 'a', focusTitle: true})
  assert.equal(document.activeElement, r.title())
  r.port().scrollTop = 0
  await r.show({id: 'b'})
  assert.equal(placeOf('a'), 900)
  await r.close()
})

test('React: you scroll after a keyboard open, and that new place is kept', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  const article = document.querySelector('article') as unknown as HTMLElement
  article.dispatchEvent(new window.WheelEvent('wheel', {bubbles: true}) as unknown as Event)
  r.port().scrollTop = 400
  await r.show({id: 'b'})
  assert.equal(placeOf('a'), 400)
  await r.close()
})

test('React: you move focus into the body yourself, and that counts as yours', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  r.blocks().focus()
  assert.equal(document.activeElement, r.blocks())
  r.port().scrollTop = 300
  await r.show({id: 'b'})
  assert.equal(placeOf('a'), 300)
  await r.close()
})
