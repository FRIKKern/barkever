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
const {appScroller, byApp, fromList, keepPlace, noteScroller, openAtTitle, placeOf, remember, forgetPlaces, useNotePlace} = await import('./note-place.ts')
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
    useNotePlace(main, id, !focusTitle)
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
  assert.equal(String(r.port().scrollTop), '0', 'the focused title is in view')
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

test('Air 5: Enter on a row of a note saved at 4230 puts the caret in the title, and the note is at the top', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a', focusTitle: true})
  assert.deepEqual(title4230(r), {focused: true, top: '0'})
  await r.close()
})

test('Air 5: the place was put back before the title focus arrived (route first, focus a render later): the focus still wins', async () => {
  remember('a', 4230)
  const r = reactPage()
  await r.show({id: 'a'})
  assert.equal(String(r.port().scrollTop), '4230')
  await r.show({id: 'a', focusTitle: true})
  assert.deepEqual(title4230(r), {focused: true, top: '0'})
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

test('(b) a late swap to the live editor does not move the scroll after the title focus', async () => {
  remember('long', 4230)
  const p = page(1000)
  const kept = keepPlace(p.editor, 'long', true)
  assert.equal(String(p.view.top), '500', 'the read-only copy is short: the place has not landed yet')
  openAtTitle(p.editor, p.title)
  assert.deepEqual({focused: has(p.title), top: String(p.view.top)}, {focused: true, top: '0'})
  p.view.height = 6000
  await p.goLive()
  resize()
  assert.deepEqual({focused: has(p.title), top: String(p.view.top)}, {focused: true, top: '0'})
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

test('Enter on the row of the note you are reading: it opens at the title, and where you were is kept for next time', async () => {
  const p = page(6000)
  const kept = keepPlace(p.editor, 'long', true)
  p.wheel(3000)
  openAtTitle(p.editor, p.title)
  assert.deepEqual({focused: has(p.title), top: String(p.view.top)}, {focused: true, top: '0'})
  kept.stop()
  assert.equal(String(placeOf('long')), '3000')
})

// The list and the note under the real router: Enter on a row navigates and asks for the title focus, as NoteList and Shell do,
// a row is a Link, and the router's scroll restoration runs once the new route has rendered, after the app's own effects.
async function routerPage(at: string) {
  document.body.innerHTML = '<div id="root"></div>'
  const tops = new WeakMap<object, number>()
  const proto = window.HTMLElement.prototype
  const before = Object.getOwnPropertyDescriptor(proto, 'scrollTop')
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      return this.isConnected ? (tops.get(this) ?? 0) : 0
    },
    // Like a browser: a scrollTop that changes fires scroll, which is how the router learns which elements to put back.
    set(this: HTMLElement, v: number) {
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
  function Note({id, focusTitle}: {id: string; focusTitle: boolean}) {
    const main = useRef<HTMLElement>(null)
    const title = useRef<HTMLTextAreaElement>(null)
    useNotePlace(main, id, !focusTitle)
    useEffect(() => void (focusTitle && openAtTitle(main.current, title.current)), [focusTitle])
    return createElement(
      'main',
      {ref: main, className: 'editor'},
      createElement('div', {className: 'ed-scroll', ...noteScroller(id)}, createElement('article', {className: 'doc'}, createElement('textarea', {ref: title, className: 'doc-title'}), createElement('div', {className: 'doc-body live'}, createElement('div', {className: 'blocks', tabIndex: 0})))),
    )
  }
  function App() {
    const s = R.useSearch({strict: false}) as {n?: string}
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
      void navigate({to: '/', search: {n: id}, ...fromList})
      setFocusTitle({id})
    }
    const rows = ['a', 'b', 'c'].map((id) => createElement(R.Link, {key: id, to: '/', search: {n: id} as never, ...fromList, className: 'row', ...{'data-note-id': id}}, id))
    return createElement('div', {className: 'app', ...appScroller(s.n)}, createElement('div', {className: 'rows', onKeyDown}, ...rows), s.n ? createElement(Note, {key: s.n, id: s.n, focusTitle: focusTitle?.id === s.n}) : null)
  }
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
  const port = () => document.querySelector('.ed-scroll') as unknown as HTMLElement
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
  // Back and Forward, as the browser buttons: the router puts back what it kept for that entry.
  const back = async () => {
    await act(async () => router.history.back())
    await settle()
  }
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
  return {port, title, read, enter, escape, click, back, forward, press, close, href: () => router.state.location.href}
}

test('Air 5, with the router: you read note a down to 3924, then Enter on the row of b (saved at 1000): b opens at its focused title', async () => {
  remember('b', 1000)
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.enter('b')
  assert.equal(r.href(), '/?n=b')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: true, top: '0'})
  await r.close()
})

test('Air 5, with the router: Enter on the row of the note you are reading at 3924 puts it at the focused title, and 3924 is kept', async () => {
  const r = await routerPage('/?n=a')
  r.read(3924)
  await r.enter('a')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: true, top: '0'})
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

test('Air 5c, with the router: a opens at its place 7521, Escape to its row and Enter put it at the title; b, then a again: a is back at 7521', async () => {
  remember('a', 7521)
  const r = await routerPage('/?n=b')
  await r.click('a')
  assert.equal(String(r.port().scrollTop), '7521')
  r.escape('a')
  await r.enter('a')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: true, top: '0'})
  await r.click('b')
  assert.equal(String(placeOf('a')), '7521', 'the title focus did not take 0 as the place')
  await r.click('a')
  assert.deepEqual({focused: has(r.title()), top: String(r.port().scrollTop)}, {focused: false, top: '7521'})
  await r.close()
})

// The review, 3924: the router keyed every note's scroller by its place in the page, the same for all of them. Opening c (no place)
// from a read down to 3924 copied a's 3924 into c's history entry, so Back to c and Forward to c put c at 3924, and a click in c then
// kept 3924 as c's place. Each note's scroller now has its own key (noteScroller): c's entry only holds what was scrolled in c.
test('with the router: a read to 3924, open c (never scrolled), open b, Back to c is at the top, and so is Forward to c', async () => {
  const r = await routerPage('/?n=a')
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
