// A long note keeps your reading place in this tab: leave it for another note, come back, and it opens where you were.
// The place is put back before the first paint, and again while the editor loads and the page changes height under it,
// until it has landed with the editor live, or until you scroll, press, type or move focus into the note yourself.
// Nothing here moves focus or announces anything. A keyboard open that puts the caret in the title wins: the note opens at the top.
// The app's own focus on open (the title on a keyboard open or Go to) goes through byApp, so it is not taken for yours.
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

export type Place = {cancel: () => void; stop: () => void}

export function keepPlace(editor: HTMLElement, id: string, restore: boolean): Place {
  const scrollport = editor.querySelector<HTMLElement>('.ed-scroll')
  const content = scrollport?.firstElementChild
  if (!scrollport || !content) return {cancel() {}, stop() {}}
  const app = editor.closest<HTMLElement>('.app')
  // On a phone the note pane does not scroll by itself; the whole app does (mobile.css).
  const viewport = () => (app && getComputedStyle(scrollport).overflowY === 'visible' ? app : scrollport)
  const body = content.querySelector('.doc-body')
  let want = restore ? places.get(id) : undefined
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
    if (yours(event.target) && !(event.type === 'focusin' && appFocus)) touched = true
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

  return {
    cancel() {
      want = undefined
    },
    stop() {
      if (stopped) return
      stopped = true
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
