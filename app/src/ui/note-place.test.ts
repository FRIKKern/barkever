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
const {appScroller, byApp, opensNote, keepPlace, noteScroller, openAtTitle, placeOf, remember, forgetPlaces, useNotePlace} = await import('./note-place.ts')
const {act, createElement, useEffect, useRef, useState} = await import('react')
const {createRoot} = await import('react-dom/client')
await unregister()
// The real router with scrollRestoration on, as in router.tsx. Under NODE_ENV=test router-core asks the router whether it is a server.
process.env.NODE_ENV = 'test'
Object.assign(globalThis, {self: window, history: window.history, addEventListener: window.addEventListener.bind(window), scrollTo: window.scrollTo.bind(window)})
const R = await import('@tanstack/react-router')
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
      tops.set(this, Math.max(0, Math.min(v, 9000)))
    },
  })
  type Props = {id: string; focusTitle?: boolean}
  function Note({id, focusTitle}: Props) {
    const main = useRef<HTMLElement>(null)
    const title = useRef<HTMLTextAreaElement>(null)
    useNotePlace(main, id, true)
    useEffect(() => void (focusTitle && openAtTitle(main.current, title.current)), [focusTitle])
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

test('React: a keyboard open of a note saved at 900 opens it at 900 with the focus on its scroller, and leaving keeps the place', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  assert.equal(document.activeElement, r.port(), 'the focus is on the note\'s scroller, in view at the place')
  assert.equal(r.port().scrollTop, 900, 'a keyboard open lands at the place, as a mouse open does')
  await r.show({id: 'b'})
  assert.equal(placeOf('a'), 900)
  await r.close()
})

test('React: a Go to open (the focus a frame late) of a note saved at 900 stays at 900, the focus on its scroller, and leaving keeps the place', async () => {
  remember('a', 900)
  const r = reactPage()
  await r.show({id: 'a'})
  assert.equal(r.port().scrollTop, 900, 'put back before Go to asks for the focus')
  await r.show({id: 'a', focusTitle: true})
  assert.equal(document.activeElement, r.port())
  assert.equal(String(r.port().scrollTop), '900', 'the focused scroller is in view at the place')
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

// The Air check, point 5: Enter on a row of a note saved 4230 px down. Asserts compare strings and booleans only.
const has = (el: object) => (document.activeElement as unknown) === el
const title4230 = (r: ReturnType<typeof reactPage>) => ({focused: has(r.title()), top: String(r.port().scrollTop)})

test('Air 6 (the rule of Air 5 changed): Enter on a row of a note saved at 4230 opens it at 4230, the focus on its scroller, not the title', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  assert.deepEqual({...title4230(r), scroller: has(r.port())}, {focused: false, top: '4230', scroller: true})
  await r.close()
})

test('Air 6: the place was put back before the keyboard focus arrived (route first, focus a render later): it stays at 4230, the focus on its scroller', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a'})
  assert.equal(String(r.port().scrollTop), '4230')
  await r.show({id: 'a', focusTitle: true})
  assert.deepEqual({...title4230(r), scroller: has(r.port())}, {focused: false, top: '4230', scroller: true})
  await r.show({id: 'b'})
  assert.equal(String(placeOf('a')), '4230', 'the keyboard open did not erase the place')
  await r.close()
})

test('a mouse open keeps the saved place 4230', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a'})
  assert.deepEqual(title4230(r), {focused: false, top: '4230'})
  await r.close()
})

test('Back to a note after a keyboard open of it goes to the saved place 4230', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  await r.show({id: 'b'})
  await r.show({id: 'a'})
  assert.equal(String(r.port().scrollTop), '4230')
  await r.close()
})

test('?line= scrolls to its line: no saved place is put back over it, even after the late swap', async () => {
  remember('long', 4230)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', false)
  p.view.height = 6000
  p.port.scrollTop = 1800 // linked-line.ts reveals the line
  const writes = p.view.writes
  await p.goLive()
  resize()
  assert.equal(String(p.view.top), '1800')
  assert.equal(String(p.view.writes), String(writes))
  kept.stop()
})

test('(b) a keyboard open while the read-only copy is short: the scroller has the focus at a clamped 500, and the place lands at 4230 once the page grows and goes live', async () => {
  remember('long', 4230)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  assert.equal(String(p.view.top), '500', 'the read-only copy is short: the place has not landed yet')
  openAtTitle(p.editor, p.title)
  assert.deepEqual({focused: has(p.title), scroller: has(p.port), top: String(p.view.top)}, {focused: false, scroller: true, top: '500'})
  p.view.height = 6000
  await p.goLive()
  resize()
  assert.deepEqual({focused: has(p.title), scroller: has(p.port), top: String(p.view.top)}, {focused: false, scroller: true, top: '4230'})
  kept.stop()
  assert.equal(String(placeOf('long')), '4230')
})

test('(e) you clicked into the body before the title focus arrived: neither focus nor scroll moves', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a'})
  r.blocks().focus()
  await r.show({id: 'a', focusTitle: true})
  assert.deepEqual({body: has(r.blocks()), top: String(r.port().scrollTop)}, {body: true, top: '4230'})
  await r.close()
})

test('Enter on the row of the note you are reading at 3000: it stays at 3000, the focus on its scroller, and 3000 is kept for next time', async () => {
  const p = page(6000)
  const kept = keepPlace(p.editor, 'long', true)
  p.wheel(3000)
  openAtTitle(p.editor, p.title)
  assert.deepEqual({title: has(p.title), scroller: has(p.port), top: String(p.view.top)}, {title: false, scroller: true, top: '3000'})
  kept.stop()
  assert.equal(String(placeOf('long')), '3000')
})

// The list and the note under the real router: Enter on a row navigates and asks for the title focus, as NoteList and Shell do,
// a row is a Link, and the router's scroll restoration runs once the new route has rendered, after the app's own effects.
async function routerPage(at: string, phone = false) {
  document.body.innerHTML = '<div id="root"></div>'
  const tops = new WeakMap<object, number>()
  const written: {el: object; top: number; on: boolean}[] = []
  const proto = window.HTMLElement.prototype
  const before = Object.getOwnPropertyDescriptor(proto, 'scrollTop')
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return this.isConnected ? (tops.get(this) ?? 0) : 0
    },
    // Like a browser: a scrollTop that changes fires scroll, which is how the router learns which elements to put back.
    set(this: HTMLElement, v: number) {
      written.push({el: this, top: v, on: this.isConnected})
      const top = Math.max(0, Math.min(v, 9000))
      if (top === (tops.get(this) ?? 0)) return
      tops.set(this, top)
      this.dispatchEvent(new window.Event('scroll') as unknown as Event)
    },
  })
  // Like a browser: focus() scrolls the focused title into view before focusin fires, unless preventScroll. The title is at the top.
  const area = window.HTMLTextAreaElement.prototype as unknown as {focus: (options?: FocusOptions) => void}
  area.focus = function (this: HTMLTextAreaElement, options?: FocusOptions) {
    const port = this.closest('.ed-scroll')
    if (!options?.preventScroll && port) port.scrollTop = 0
    ;(window.HTMLElement.prototype.focus as unknown as (o?: FocusOptions) => void).call(this, options)
  }
  type S = {n?: string; view?: string}
  const NOTES = ['a', 'b', 'c']
  // A [[link]] in the body opens its note as BodyCanvas does.
  // As the Editor: focusTitle is Shell's object, so Enter on the row of the note you are reading runs the title effect again,
  // and the place is asked for whatever opened the note (the keyboard open decides in openAtTitle).
  function Note({id, focusTitle}: {id: string; focusTitle?: {id: string}}) {
    const main = useRef<HTMLElement>(null)
    const title = useRef<HTMLTextAreaElement>(null)
    const navigate = R.useNavigate()
    useNotePlace(main, id, true)
    useEffect(() => void (focusTitle && openAtTitle(main.current, title.current)), [focusTitle])
    const follow = (e: {target: EventTarget; preventDefault: () => void}) => {
      const to = (e.target as HTMLElement).closest?.('[data-note-link]')?.getAttribute('data-note-link')
      if (to) (e.preventDefault(), navigate({to: '/', search: (prev: S) => ({...prev, n: to}), ...opensNote} as never))
    }
    const links = NOTES.filter((n) => n !== id).map((n) => createElement('a', {key: n, className: 'wl', href: `/?n=${n}`, 'data-note-link': n}, n))
    return createElement(
      'main',
      {ref: main, className: 'editor'},
      createElement('div', {className: 'ed-scroll', ...noteScroller(id), style: phone ? {overflowY: 'visible'} : undefined}, createElement('article', {className: 'doc', onClick: follow}, createElement('textarea', {ref: title, className: 'doc-title'}), createElement('div', {className: 'doc-body live'}, createElement('div', {className: 'blocks', tabIndex: 0}, ...links)))),
    )
  }
  // The map replaces the whole app while it is on, and a dot opens its note as NotesMap does.
  function NotesMap() {
    const navigate = R.useNavigate()
    const open = (n: string) => navigate({to: '/', search: (prev: S) => ({...prev, n, view: undefined}), ...opensNote} as never)
    return createElement('div', {className: 'map'}, ...NOTES.map((n) => createElement('button', {key: n, className: 'dot', 'data-note-id': n, onClick: () => void open(n)}, n)))
  }
  function App() {
    const s = R.useSearch({strict: false}) as S
    const navigate = R.useNavigate()
    const [focusTitle, setFocusTitle] = useState<{id: string}>()
    const shown = useRef(s.n)
    useEffect(() => {
      if (shown.current && shown.current !== s.n) setFocusTitle(undefined)
      shown.current = s.n
    }, [s.n])
    const onKeyDown = (e: {key: string; target: EventTarget; preventDefault: () => void}) => {
      const id = (e.target as HTMLElement).dataset.noteId
      if (e.key !== 'Enter' || !id) return
      e.preventDefault()
      void navigate({to: '/', search: {n: id}, ...opensNote})
      setFocusTitle({id})
    }
    // Go to in the palette, as Shell's choose: navigate, then the title focus a frame later.
    goTo = (id: string) => void navigate({to: '/', search: {n: id}, ...opensNote}).then(() => window.requestAnimationFrame(() => setFocusTitle({id})))
    if (s.view === 'map') return createElement(NotesMap)
    const rows = NOTES.map((id) => createElement(R.Link, {key: id, to: '/', search: {n: id} as never, ...opensNote, className: 'row', ...{'data-note-id': id}}, id))
    // A note in the drawer (Shortcuts, Recent), as Sidebar links it.
    const side = NOTES.map((id) => createElement(R.Link, {key: id, to: '/', search: {...s, view: undefined, n: id} as never, ...opensNote, className: 'si', ...{'data-note-id': id}}, id))
    const map = createElement(R.Link, {key: 'map', to: '/', search: {...s, view: 'map'} as never, className: 'side-map'}, 'Map')
    // Connections: a link to every other note, as Rail lists them.
    const rail = NOTES.filter((id) => id !== s.n).map((id) => createElement(R.Link, {key: id, to: '/', search: {...s, n: id} as never, ...opensNote, className: 'rel-row', ...{'data-note-id': id}}, id))
    return createElement(
      'div',
      {className: 'app', ...appScroller(s.n)},
      createElement('nav', {className: 'side'}, ...side, map),
      createElement('div', {className: 'rows', onKeyDown}, ...rows),
      s.n ? createElement(Note, {key: s.n, id: s.n, focusTitle: focusTitle?.id === s.n ? focusTitle : undefined}) : null,
      s.n ? createElement('aside', {className: 'rail'}, ...rail) : null,
    )
  }
  let goTo = (_id: string) => {}
  const router = R.createRouter({routeTree: R.createRootRoute({component: App}), history: R.createMemoryHistory({initialEntries: [at]}), scrollRestoration: true, isServer: false})
  const root = createRoot(document.getElementById('root') as unknown as HTMLElement)
  // Settled: the route has rendered, the router has run its scroll restoration, and React has run every effect.
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 20 && (router.state.status !== 'idle' || router.state.location.href !== router.latestLocation.href); i++) await new Promise((r) => setTimeout(r, 0))
      await new Promise((r) => setTimeout(r, 0))
    })
  await act(async () => root.render(createElement(R.RouterProvider, {router})))
  await settle()
  // On a phone the whole app scrolls (mobile.css): the list and the note share one scroller.
  const port = () => document.querySelector(phone ? '.app' : '.ed-scroll') as unknown as HTMLElement
  const row = (id: string) => document.querySelector(`.row[data-note-id="${id}"]`) as unknown as HTMLElement
  const title = () => document.querySelector('.doc-title') as unknown as HTMLElement
  const read = (y: number) => {
    ;(document.querySelector('article') as unknown as HTMLElement).dispatchEvent(new window.WheelEvent('wheel', {bubbles: true}) as unknown as Event)
    port().scrollTop = y
  }
  const enter = async (id: string) => {
    row(id).focus()
    await act(async () => void row(id).dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}) as unknown as Event))
    await settle()
  }
  const click = async (id: string) => {
    await act(async () => void row(id).dispatchEvent(new window.MouseEvent('click', {button: 0, bubbles: true, cancelable: true}) as unknown as Event))
    await settle()
  }
  // Escape from the body of the note to its row, as the Editor does: a key pressed in the note, then focus on the row.
  const escape = (id: string) => {
    const blocks = document.querySelector('.blocks') as unknown as HTMLElement
    blocks.focus()
    blocks.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}) as unknown as Event)
    row(id).focus()
  }
  // Forward, as the browser button: the router puts back what it kept for that entry.
  const forward = async () => {
    await act(async () => router.history.forward())
    await settle()
  }
  // A press in the body of the note, as a click into it: from here on the scroll counts as yours.
  const press = () => (document.querySelector('.blocks') as unknown as HTMLElement).dispatchEvent(new window.PointerEvent('pointerdown', {bubbles: true}) as unknown as Event)
  const close = async () => {
    await act(async () => root.unmount())
    delete (area as {focus?: unknown}).focus
    if (before) Object.defineProperty(proto, 'scrollTop', before)
  }
  // A click on the element that opens a note: a list row, a drawer item, a [[link]] in the body, a Connections link, a dot on the map.
  const open = async (selector: string) => {
    const el = document.querySelector(selector) as unknown as HTMLElement
    assert.ok(el, selector)
    await act(async () => void el.dispatchEvent(new window.MouseEvent('click', {button: 0, bubbles: true, cancelable: true}) as unknown as Event))
    await settle()
  }
  const go = async (id: string) => {
    await act(async () => goTo(id))
    await settle()
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))))
  }
  const back = async () => {
    await act(async () => router.history.back())
    await settle()
  }
  // Every scrollTop written into the note's scroller now on the page, by anyone.
  const writes = () => written.filter((w) => w.el === port()).map((w) => w.top)
  // Every scrollTop written into an element that was off the page at the time: a note that had already left.
  const detachedWrites = () => written.filter((w) => !w.on).length
  return {port, title, read, enter, escape, click, open, go, back, forward, press, writes, detachedWrites, close, href: () => router.state.location.href}
}

test('Air 6 (was Air 5), with the router: you read note a down to 3924, then Enter on the row of b (saved at 1000): b opens at 1000, the focus on its scroller', async () => {
  remember('b', 1000)
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.enter('b')
  assert.equal(r.href(), '/?n=b')
  assert.deepEqual({focused: has(r.title()), scroller: has(r.port()), top: String(r.port().scrollTop)}, {focused: false, scroller: true, top: '1000'})
  await r.close()
})

test('Air 6 (was Air 5), with the router: Enter on the row of the note you are reading at 3924 keeps it at 3924, the focus on its scroller, and 3924 is kept', async () => {
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.enter('a')
  assert.deepEqual({focused: has(r.title()), scroller: has(r.port()), top: String(r.port().scrollTop)}, {focused: false, scroller: true, top: '3924'})
  await r.click('b')
  assert.equal(String(placeOf('a')), '3924')
  await r.close()
})

test('with the router: a click on the row of b (saved at 4230), coming from a read down to 3924, opens b at 4230', async () => {
  remember('b', 4230)
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.click('b')
  assert.equal(r.href(), '/?n=b')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: false, top: '4230'})
  await r.close()
})

test('Air 6 (was Air 5c), with the router: a opens at its place 7521, Escape to its row and Enter keep it at 7521; b, then a again: a is back at 7521', async () => {
  remember('a', 7521)
  const r = await routerPage('/?n=b')
  await r.click('a')
  assert.equal(String(r.port().scrollTop), '7521')
  r.escape('a')
  await r.enter('a')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: false, top: '7521'})
  await r.click('b')
  assert.equal(String(placeOf('a')), '7521', 'the keyboard open did not take 0 as the place')
  await r.click('a')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: false, top: '7521'})
  await r.close()
})

// The follow-up to Air 5: every forward open of a note leaves its scroll to the note. You read a down to 3924, then open c, which has
// no saved place, another way than a row: c opens at the top, not at a's 3924.
const forward: [string, (r: Awaited<ReturnType<typeof routerPage>>) => Promise<void>][] = [
  ['a pick in the drawer', (r) => r.open('nav.side .si[data-note-id="c"]')],
  ['a [[link]] in the body', (r) => r.open('.blocks a.wl[data-note-link="c"]')],
  ['a Connections link', (r) => r.open('aside.rail .rel-row[data-note-id="c"]')],
  ['Go to in the palette', (r) => r.go('c')],
  ['a dot on the map', async (r) => (await r.open('nav.side .side-map'), await r.open('.map .dot[data-note-id="c"]'))],
]
for (const [how, opening] of forward)
  test(`with the router: ${how} from a read down to 3924 opens c (no saved place) at the top`, async () => {
    const r = await routerPage('/?n=a')
    r.read(3924)
    await opening(r)
    assert.equal(r.href(), '/?n=c')
    assert.equal(String(r.port().scrollTop), '0')
    assert.equal(r.writes().includes(3924), false, `no write of a's 3924 into c, not even for a frame: ${r.writes()}`)
    assert.equal(String(placeOf('a')), '3924', 'a keeps its own place')
    await r.close()
  })

test('with the router: Back still goes through the router, and puts a back at 3924 with no saved place of its own', async () => {
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.open('aside.rail .rel-row[data-note-id="c"]')
  assert.equal(String(r.port().scrollTop), '0')
  forgetPlaces()
  await r.back()
  assert.equal(r.href(), '/?n=a')
  assert.equal(String(r.port().scrollTop), '3924')
  await r.close()
})

test('with the router: Back after Enter on the row of the note you are reading still goes through the router', async () => {
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.click('b')
  r.read(2000)
  await r.enter('b')
  assert.equal(String(r.port().scrollTop), '2000')
  forgetPlaces()
  await r.back()
  assert.equal(r.href(), '/?n=a')
  assert.equal(String(r.port().scrollTop), '3924')
  await r.close()
})

// Every <Link> and every {to: '/', …} the app navigates with, as source text: an opening tag up to its closing >, an object up to its }.
function openers(src: string) {
  const found: {line: number; text: string}[] = []
  const skipString = (i: number) => {
    const quote = src[i]
    for (i++; i < src.length && src[i] !== quote; i++) if (src[i] === '\\') i++
    return i
  }
  const scan = (from: number, tag: boolean) => {
    let depth = 0
    for (let i = from; i < src.length; i++) {
      const c = src[i]
      if (c === "'" || c === '"' || c === '`') i = skipString(i)
      else if (c === '{' || c === '(' || c === '[') depth++
      else if (c === '}' || c === ')' || c === ']') {
        depth--
        if (!tag && depth === 0) return src.slice(from, i + 1)
      } else if (tag && depth === 0 && c === '>' && src[i - 1] !== '=') return src.slice(from, i + 1)
    }
    return src.slice(from)
  }
  for (const m of src.matchAll(/<Link\b|\{to: '\/'/g)) found.push({line: src.slice(0, m.index).split('\n').length, text: scan(m.index, m[0] === '<Link')})
  return found
}
// Opens a note: sets n to something (n: id, or the shorthand n), not n: undefined.
const opensANote = (text: string) => /\bn: (?!undefined\b)|[{,]\s*n\s*[,}]/.test(text)

test('every Link and navigation in the app that opens a note leaves its scroll to the note (opensNote)', async () => {
  const {readdirSync, readFileSync} = await import('node:fs')
  const dir = new URL('.', import.meta.url)
  const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
  const opening: string[] = []
  const missing: string[] = []
  for (const f of files)
    for (const {line, text} of openers(readFileSync(new URL(f, dir), 'utf8')))
      if (opensANote(text)) (opening.push(`${f}:${line}`), /\bopensNote\b/.test(text) || missing.push(`${f}:${line}`))
  assert.deepEqual(missing, [])
  // The scan finds them: the list, the drawer, [[links]] (canvas and read-only copy), Connections, the cluster, the map, citations, tasks.
  for (const f of ['NoteList.tsx', 'Sidebar.tsx', 'BodyCanvas.tsx', 'NoteDocument.tsx', 'Rail.tsx', 'LinkGraph.tsx', 'Cluster.tsx', 'NotesMap.tsx', 'Ask.tsx', 'Board.tsx'])
    assert.ok(opening.some((at) => at.startsWith(`${f}:`)), `${f} opens a note: ${opening}`)
  assert.ok(opening.length >= 20, String(opening.length))
})

test('on a phone, with the router: a tap on the row of c (no saved place) from a read down to 3924 opens c at the top', async () => {
  const r = await routerPage('/?n=a', true)
  r.read(3924)
  await r.click('c')
  assert.equal(r.href(), '/?n=c')
  assert.equal(String(r.port().scrollTop), '0')
  assert.equal(String(placeOf('a')), '3924')
  await r.close()
})

test('on a phone, with the router: a tap on the row of b (saved at 4230) from a read down to 3924 opens b at 4230', async () => {
  remember('b', 4230)
  const r = await routerPage('/?n=a', true)
  r.read(3924)
  await r.click('b')
  assert.equal(String(r.port().scrollTop), '4230')
  await r.close()
})

test('on a phone, with the router: Back from c to a puts a back at 3924', async () => {
  const r = await routerPage('/?n=a', true)
  r.read(3924)
  await r.click('c')
  forgetPlaces()
  await r.back()
  assert.equal(String(r.port().scrollTop), '3924')
  await r.close()
})

// The review, 3924: the router keyed every note's scroller by its place in the page, the same for all of them. Opening c (no place)
// from a read down to 3924 copied a's 3924 into c's history entry, so Back to c and Forward to c put c at 3924, and a click in c then
// kept 3924 as c's place. Each note's scroller now has its own key (noteScroller): c's entry only holds what was scrolled in c.
for (const phone of [false, true])
  test(`${phone ? 'on a phone, ' : ''}with the router: a read to 3924, open c (never scrolled), open b, Back to c is at the top, and so is Forward to c`, async () => {
    const r = await routerPage('/?n=a', phone)
    r.read(3924)
    await r.click('c')
    assert.deepEqual({at: r.href(), top: String(r.port().scrollTop)}, {at: '/?n=c', top: '0'})
    await r.click('b')
    await r.back()
    assert.deepEqual({at: r.href(), top: String(r.port().scrollTop)}, {at: '/?n=c', top: '0'}, 'Back to c')
    await r.back()
    assert.deepEqual({at: r.href(), top: String(r.port().scrollTop)}, {at: '/?n=a', top: '3924'}, 'Back to a')
    await r.forward()
    assert.deepEqual({at: r.href(), top: String(r.port().scrollTop)}, {at: '/?n=c', top: '0'}, 'Forward to c')
    r.press()
    await r.click('b')
    assert.equal(placeOf('c'), undefined, 'a click in c and leaving keeps no place for c')
    await r.back()
    r.press()
    await r.click('a')
    assert.equal(placeOf('c'), undefined, 'Back to c, a click in c and leaving keeps no place for c')
    await r.close()
  })

test('with the router: Back to a read down to 3924 puts it back at 3924, from the router alone', async () => {
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.click('c')
  await r.click('b')
  await r.back()
  // The note's own saved place is gone, so what lands is the router's entry for a, under a's own key.
  forgetPlaces()
  await r.back()
  assert.deepEqual({at: r.href(), top: String(r.port().scrollTop)}, {at: '/?n=a', top: '3924'})
  await r.close()
})

// Air 6 (#210): Enter on a's row, read down to 4000, leave a by Escape or by the app's back button, Enter on a's row again.
// a opens where you left it, at 1280 and at 390, and the focus is on the note itself, in view, not on a title 4000 px up.
const leaving: [string, (r: Awaited<ReturnType<typeof routerPage>>) => Promise<void>][] = [
  ['Escape to its row', async (r) => r.escape('a')],
  // The back button is in the note's head: a press in the note, then history.back(), as back.go() does when the list is behind.
  ["the app's back button", async (r) => (r.press(), await r.back())],
]
for (const phone of [false, true])
  for (const [how, leave] of leaving)
    test(`${phone ? 'on a phone, ' : ''}Air 6, with the router: Enter on a, read to 4000, leave by ${how}, Enter on a again: a is back at 4000`, async () => {
      const r = await routerPage('/', phone)
      await r.enter('a')
      assert.deepEqual({at: r.href(), top: String(r.port().scrollTop), title: has(r.title())}, {at: '/?n=a', top: '0', title: true}, 'first open: no place, the caret in the title')
      r.read(4000)
      await leave(r)
      await r.enter('a')
      const focus = document.activeElement as unknown as HTMLElement | null
      assert.deepEqual(
        {at: r.href(), top: String(r.port().scrollTop), title: has(r.title()), scroller: focus === document.querySelector('.ed-scroll'), tabindex: focus?.getAttribute?.('tabindex')},
        {at: '/?n=a', top: '4000', title: false, scroller: true, tabindex: '-1'},
      )
      assert.equal(String(placeOf('a')), '4000')
      assert.equal(r.detachedWrites(), 0, 'no scroll written into a note that left the page')
      await r.close()
    })

test('Air 6, with the router: the newer place wins: back at 4000, read on to 5000, leave, Enter again: 5000, never the old 4000', async () => {
  const r = await routerPage('/')
  await r.enter('a')
  r.read(4000)
  await r.click('b')
  await r.enter('a')
  assert.equal(String(r.port().scrollTop), '4000')
  r.read(5000)
  await r.click('b')
  assert.equal(String(placeOf('a')), '5000')
  await r.enter('a')
  assert.equal(String(r.port().scrollTop), '5000')
  assert.equal(r.writes().includes(4000), false, `no write of the old 4000 into the reopened a: ${r.writes()}`)
  assert.equal(r.detachedWrites(), 0)
  await r.close()
})

test('Air 6: a keyboard open of a note with a place, the editor still loading: it lands, you read on, and the late swap does not pull you back', async () => {
  remember('a', 4000)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'a', true)
  openAtTitle(p.editor, p.title)
  assert.deepEqual({title: has(p.title), top: String(p.view.top)}, {title: false, top: '500'}, 'the read-only copy is short: clamped, not sent to 0')
  p.view.height = 6000
  resize()
  assert.equal(String(p.view.top), '4000', 'lands once the page grows')
  p.wheel(1200)
  const writes = p.view.writes
  await p.goLive()
  resize()
  assert.deepEqual({top: String(p.view.top), writes: p.view.writes}, {top: '1200', writes}, 'no jump back to 4000 after the await')
  kept.stop()
  assert.equal(String(placeOf('a')), '1200', 'where you read last, not the stale 4000')
})

test('Air 6: you scroll before the place landed, then Escape and Enter: the place not landed is dropped, and the late swap does not pull you to it', async () => {
  remember('a', 4230)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'a', true)
  assert.equal(String(p.view.top), '500', 'the read-only copy is short: clamped, 4230 not landed yet')
  p.wheel(200)
  openAtTitle(p.editor, p.title)
  assert.deepEqual({scroller: has(p.port), top: String(p.view.top), place: String(placeOf('a'))}, {scroller: true, top: '200', place: '200'})
  const writes = p.view.writes
  p.view.height = 6000
  resize()
  await p.goLive()
  resize()
  assert.deepEqual({top: String(p.view.top), writes: p.view.writes}, {top: '200', writes}, 'no pull to the old 4230 after the await')
  assert.equal(String(placeOf('a')), '200')
  kept.stop()
  assert.equal(String(placeOf('a')), '200', 'the place matches what you see')
})

test('Air 6: you leave a keyboard-opened note before it loaded: no write from the note that left, and its place stands', async () => {
  remember('a', 4000)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'a', true)
  openAtTitle(p.editor, p.title)
  kept.stop()
  const writes = p.view.writes
  p.view.height = 6000
  await p.goLive()
  resize()
  assert.equal(p.view.writes, writes)
  assert.equal(String(placeOf('a')), '4000', 'the clamped 500 is not your place')
})

test('Air 6: a keyboard open of a note with no place still puts the caret in the title, at the top', async () => {
  const p = page(6000)
  p.view.top = 3000
  const kept = keepPlace(p.editor, 'c', true)
  openAtTitle(p.editor, p.title)
  assert.deepEqual({title: has(p.title), top: String(p.view.top)}, {title: true, top: '0'})
  kept.stop()
  assert.equal(placeOf('c'), undefined)
})

test('Air 6: the scroller is focusable (tabindex -1) only while it has the focus: a window switch keeps it, a move on drops it', async () => {
  remember('a', 4000)
  const p = page(6000)
  const kept = keepPlace(p.editor, 'a', true)
  assert.equal(p.port.hasAttribute('tabindex'), false, 'no Tab stop before a keyboard open')
  openAtTitle(p.editor, p.title)
  assert.deepEqual({scroller: has(p.port), tabindex: p.port.getAttribute('tabindex')}, {scroller: true, tabindex: '-1'})
  // Another window takes the focus: the scroller hears blur, but it is still the page's active element.
  p.port.dispatchEvent(new window.FocusEvent('blur') as unknown as Event)
  assert.deepEqual({scroller: has(p.port), tabindex: p.port.getAttribute('tabindex')}, {scroller: true, tabindex: '-1'}, 'kept for the return')
  p.search.focus()
  assert.deepEqual({scroller: has(p.port), tabindex: p.port.hasAttribute('tabindex')}, {scroller: false, tabindex: false}, 'dropped once the focus moved on')
  kept.stop()
})

test('the Editor asks for the place on every open, a keyboard open included, and its scroller is a named region (WCAG 4.1.2)', async () => {
  const {readFileSync} = await import('node:fs')
  const src = readFileSync(new URL('Editor.tsx', import.meta.url), 'utf8')
  const calls = [...src.matchAll(/useNotePlace\([^)]*\)/g)].map((m) => m[0])
  assert.equal(calls.length, 1, String(calls))
  assert.doesNotMatch(calls[0], /focusTitle/, 'a keyboard open must not skip the place: openAtTitle decides where the focus goes')
  const scroller = src.match(/<div className="ed-scroll"[^>]*>/)?.[0] ?? ''
  assert.match(scroller, /\brole="region"/)
  assert.match(scroller, /\baria-label=\{title \|\| 'Note text'\}/)
})

test('the focused scroller draws its ring inside its own box, so the app cannot clip it (WCAG 2.4.7)', async () => {
  const {readFileSync} = await import('node:fs')
  const css = readFileSync(new URL('../styles/editor.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = css.match(/(?:^|\})\s*\.ed-scroll:focus-visible\s*\{([^}]*)\}/)
  assert.ok(rule, '.ed-scroll:focus-visible is missing from editor.css')
  const offset = rule[1].match(/outline-offset:\s*(-?[\d.]+)px/)
  assert.ok(offset && Number(offset[1]) < 0, `outline-offset must be negative: ${rule[1].trim()}`)
})

// A keyboard open asks the note on the page for its place only while that note still restores it.
const keyboardOpen: [string, (kept: ReturnType<typeof keepPlace>) => void, boolean][] = [
  ['?line= placed the note (no restore)', () => {}, false],
  ['the restore was called off (cancel, as ?line= or a body focus arriving later)', (kept) => kept.cancel(), true],
  ['the note has already left (stop)', (kept) => kept.stop(), true],
]
for (const [how, before, restore] of keyboardOpen)
  test(`Air 6: a keyboard open after ${how} puts the caret in the title, not on the scroller`, async () => {
    remember('a', 4000)
    const p = page(6000)
    const kept = keepPlace(p.editor, 'a', restore)
    before(kept)
    openAtTitle(p.editor, p.title)
    assert.deepEqual({title: has(p.title), scroller: has(p.port), tabindex: p.port.hasAttribute('tabindex')}, {title: true, scroller: false, tabindex: false})
    kept.stop()
  })

test('Air 6: the scroller takes the focus without the browser scrolling it into view (the place is set by keepPlace, not by focus)', async () => {
  remember('a', 4000)
  const p = page(6000)
  const kept = keepPlace(p.editor, 'a', true)
  const asked: unknown[] = []
  const focus = p.port.focus.bind(p.port)
  p.port.focus = (options?: FocusOptions) => (asked.push(options), focus(options))
  openAtTitle(p.editor, p.title)
  assert.deepEqual(asked, [{preventScroll: true}])
  kept.stop()
})
