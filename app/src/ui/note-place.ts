// A long note keeps your reading place in this tab: leave it for another note, come back, and it opens where you were.
// The place is put back before the first paint, and again while the editor loads and the page changes height under it,
// until it has landed with the editor live, or until you scroll, press, type or move focus into the note yourself.
// Nothing here announces anything. A keyboard open lands where a mouse open does (openAtTitle): a note with a place opens at it,
// with the focus on the note's own scroller; a note without one puts the caret in the title, at the top.
// The app's own focus on open (the scroller or the title, on a keyboard open or Go to) goes through byApp, so it is not taken for yours.
// A place is written only when you leave a note you scrolled, pressed or typed in yourself; an open that never reached its place
// (the editor still loading, the page still short) leaves the old place standing.
import {useLayoutEffect, useRef, type RefObject} from 'react'

const KEEP = 100
const places = new Map<string, number>()

export const placeOf = (id: string) => places.get(id)

export function remember(id: string, top: number) {
  places.delete(id)
  if (top >= 1) places.set(id, Math.round(top))
  while (places.size > KEEP) places.delete(places.keys().next().value!)
}

export const forgetPlaces = () => places.clear()

// Focus the app moves itself, not the user. focusin fires inside focus(), so anything that lands while run() is on the stack is the app's.
let appFocus = 0
export function byApp(run: () => void) {
  appFocus++
  try {
    run()
  } finally {
    appFocus--
  }
}

// On a phone the note pane does not scroll by itself; the whole app does (mobile.css).
function viewportOf(editor: HTMLElement) {
  const scrollport = editor.querySelector<HTMLElement>('.ed-scroll')
  const app = editor.closest<HTMLElement>('.app')
  return scrollport && app && getComputedStyle(scrollport).overflowY === 'visible' ? app : scrollport
}

// The note on the page, by its editor element: a keyboard open asks it for the note's place, and takes what you read since it opened.
type Shown = {id: string; keeps: () => boolean; settle: () => void}
const shown = new WeakMap<HTMLElement, Shown>()

// A keyboard open (Enter on a row, Go to, a drawer pick, a new note). A note with a place opens at it, however you left it (Escape,
// the app's back button, another note): the focus goes to the note's own scroller, which is in view wherever the place lands
// (WCAG 2.4.11), and PageDown and the arrows read on from there. A note without a place puts the caret in the title, at the top.
// If you already moved into the note yourself before the open finished (a click in the body while Go to waits a frame), neither
// focus nor scroll moves.
export function openAtTitle(editor: HTMLElement | null, title: HTMLElement | null) {
  if (!editor || !title) return
  const at = document.activeElement
  if (at && at !== title && editor.contains(at)) return
  const note = shown.get(editor)
  // Escape to its row, then Enter on it: the note never left the page, so where you read it is its place now.
  note?.settle()
  const scrollport = editor.querySelector<HTMLElement>('.ed-scroll')
  if (note?.keeps() && scrollport && placeOf(note.id) !== undefined) {
    if (!scrollport.hasAttribute('tabindex')) {
      scrollport.tabIndex = -1
      const drop = () => {
        // Switching windows blurs the scroller but leaves it the active element; keep it focusable for the return.
        if (document.activeElement === scrollport) return
        scrollport.removeAttribute('tabindex')
        scrollport.removeEventListener('blur', drop)
      }
      scrollport.addEventListener('blur', drop)
    }
    byApp(() => scrollport.focus({preventScroll: true}))
    return
  }
  // No scroll from the focus itself: a browser scrolls a focused element into view before focusin fires, so the note would read
  // its place as 0 there and forget it (the Air, 5c). The top is set just below, after the place was kept.
  byApp(() => title.focus({preventScroll: true}))
  const port = viewportOf(editor)
  if (port) port.scrollTop = 0
}

// Every forward open of a note is placed here, not by the router: a row in the list, a drawer pick, a [[link]], a Connections link,
// Go to, the map, a citation, a task card, a new note. With scrollRestoration on, the router remembers the note's scroller by its place
// in the page and, once the new route has rendered, writes the scrollTop it read when the navigation began back into it: into the next
// note when you came from another one, into the same note when you press Enter on its own row. That write lands after openAtTitle and
// after the saved place, so a focused title ended up thousands of pixels off-screen, and a note with no place opened part-way down.
// Every navigation that opens a note passes this (note-place.test.ts checks the source). Back and Forward still go through the router.
export const opensNote = {resetScroll: false} as const

// What the router keys a note's scroller by. Left alone, it keys a scroller by its place in the page, and that is the same for every
// note: opening c (never scrolled) after reading a down to 3924 copied a's 3924 into c's history entry, so Back to c, or Forward to it,
// put c at 3924, and a click in c then kept 3924 as c's place. With a key of its own, a's entry only finds a's scroller, and c's entry
// only holds what you scrolled in c. On a desktop that is the note's .ed-scroll. On a phone the whole app scrolls (mobile.css), so the
// app carries a key of its own for the open note, and another while no note is open, which keeps the list's place apart from the
// notes'. The two keys differ: the router puts a place back on the first element that carries its key.
export const noteScroller = (id: string) => ({'data-scroll-restoration-id': `note-${id}`})
export const appScroller = (id: string | undefined) => ({'data-scroll-restoration-id': id ? `app-note-${id}` : 'app-list'})

export type Place = {cancel: () => void; stop: () => void}

export function keepPlace(editor: HTMLElement, id: string, restore: boolean): Place {
  const scrollport = editor.querySelector<HTMLElement>('.ed-scroll')
  const content = scrollport?.firstElementChild
  if (!scrollport || !content) return {cancel() {}, stop() {}}
  const viewport = () => viewportOf(editor) ?? scrollport
  const body = content.querySelector('.doc-body')
  let want = restore ? places.get(id) : undefined
  let keep = restore
  let touched = false
  let stopped = false

  const place = () => {
    if (touched || want === undefined) return
    const port = viewport()
    port.scrollTop = want
    // Landed only counts once the editor is live: until then the read-only copy is swapped out and the page height changes.
    if (body?.classList.contains('live') && Math.abs(port.scrollTop - want) < 1) want = undefined
  }
  const yours = (target: EventTarget | null) => target instanceof Node && (editor.contains(target) || target === viewport())
  const takeOver = (event: Event) => {
    if (!yours(event.target)) return
    // You took over (scroll, press, key or your own focus): a place not yet landed is dropped with it, so nothing that runs later
    // (the editor going live, a resize, Escape and Enter clearing touched) can pull you back to it.
    if (event.type !== 'focusin' || !appFocus) return void ((touched = true), (want = undefined))
    // The app focused the note's own scroller (a keyboard open of a note with a place): the place keeps landing.
    if (event.target === scrollport) return
    // The app's focus on open wins: a place not yet landed is dropped, so a late swap cannot scroll away from the focused title.
    want = undefined
    // A keyboard open of the note you were already reading keeps where you were for next time; what you do after it counts anew.
    if (touched) (remember(id, viewport().scrollTop), (touched = false))
  }

  const listeners = new AbortController()
  const {signal} = listeners
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) document.addEventListener(type, takeOver, {capture: true, passive: true, signal})
  editor.addEventListener('focusin', takeOver, {signal})
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined
  resized?.observe(content)
  const swapped = new MutationObserver(place)
  if (body) swapped.observe(body, {attributes: true, attributeFilter: ['class']})
  place()
  // A note with no place opens at the top, with its title in view. On a phone the app's one scroller still holds the list's or the
  // last note's scroll, and the router (opensNote) no longer moves it. A keyboard open, Go to and ?line= place the note themselves.
  if (restore && !places.has(id) && viewport().scrollTop) viewport().scrollTop = 0
  // stop() takes it off the editor, so a note that has left is never asked.
  const me: Shown = {id, keeps: () => keep, settle: () => void (touched && (remember(id, viewport().scrollTop), (touched = false)))}
  shown.set(editor, me)

  return {
    cancel() {
      want = undefined
      keep = false
    },
    stop() {
      if (stopped) return
      stopped = true
      if (shown.get(editor) === me) shown.delete(editor)
      listeners.abort()
      resized?.disconnect()
      swapped.disconnect()
      if (touched) remember(id, viewport().scrollTop)
    },
  }
}

// Layout effects: the place is put back before the first paint, and read back while the old note is still in the page.
export function useNotePlace(editor: RefObject<HTMLElement | null>, id: string, restore: boolean) {
  const place = useRef<Place>(undefined)
  useLayoutEffect(() => {
    if (!editor.current) return
    const kept = keepPlace(editor.current, id, restore)
    place.current = kept
    return () => {
      kept.stop()
      place.current = undefined
    }
  }, [id])
  useLayoutEffect(() => void (!restore && place.current?.cancel()), [restore])
}
