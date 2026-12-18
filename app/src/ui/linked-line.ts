// An applied edit arms a reveal when the row was visible before it and is fully offscreen after it.
// A later edit never disarms it, and neither does a scroll the user did not make: a resize clamp, scroll anchoring, a programmatic scroll or the reveal itself.
// Only a user gesture disarms it: a wheel or trackpad scroll, a one-finger touch drag, a scroll key outside a text field, a press on a classic scrollbar,
// a pointer press on the scroll container that moves its scrollTop before release (overlay scrollbars), or a page or Home/End key in a text field that moves scrollTop its way within KEY_SCROLL_MS (PageDown, fn+↓).
// The reveal runs when editing focus leaves, or at once when nothing is focused, and only scrolls if the row is still fully offscreen.
import {findLine, type Spot} from '../lib/board'
import type {CanvasElement} from '../lib/canvas-load'
import type {Block} from '../lib/model'

export const lineSelector = (spot: Spot) => `[data-bp-id="${CSS.escape(spot.block)}"] > li:nth-child(${spot.item + 1})`

export function lineIn(container: Element | null | undefined, spot: Spot): Element | undefined {
  const id = `[data-bp-id="${CSS.escape(spot.block)}"]`
  const lists = [...(container?.querySelectorAll(`[data-type="taskList"]${id}, ul.tasks${id}`) ?? [])].filter((el) => !el.parentElement?.closest('[data-bp-id]') && el.querySelector(':scope > li'))
  const li = lists[spot.nth ?? 0]?.children[spot.item]
  return li?.tagName === 'LI' ? li : undefined
}

const EDITOR_FOCUS = 'bp-paper-canvas :focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, [role="textbox"]:focus'
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '])
const TEXT_FIELD = 'input, textarea, select, [role="textbox"]'
const KEY_SCROLL_MS = 100
const PAGE_KEYS: Record<string, 1 | -1> = {PageDown: 1, End: 1, PageUp: -1, Home: -1}

function onScrollbar(port: HTMLElement, x: number, y: number) {
  const rect = port.getBoundingClientRect()
  const css = getComputedStyle(port)
  const left = rect.left + port.clientLeft
  const top = rect.top + port.clientTop
  const leftGutter = x >= rect.left + parseFloat(css.borderLeftWidth) && x < left
  const rightGutter = x >= left + port.clientWidth && x < rect.right - parseFloat(css.borderRightWidth)
  const bottomGutter = y >= top + port.clientHeight && y < rect.bottom - parseFloat(css.borderBottomWidth)
  return (port.scrollHeight > port.clientHeight && (leftGutter || rightGutter)) || (port.scrollWidth > port.clientWidth && bottomGutter)
}

export function followLinkedLine(root: HTMLElement, canvas: CanvasElement | null, line: string, currentLine: () => string | undefined, readOnlyBlocks: () => Block[]) {
  const editor = root.closest('main.editor')!
  const scrollport = root.closest<HTMLElement>('.ed-scroll')!
  const app = root.closest<HTMLElement>('.app')!
  const viewport = () => getComputedStyle(scrollport).overflowY === 'visible' ? app : scrollport
  const row = (blocks = canvas?.blocks ?? readOnlyBlocks()) => {
    const spot = findLine(blocks, line)
    return spot && spot !== 'gone' ? lineIn(canvas ?? root.querySelector('.blocks'), spot) : undefined
  }
  const inView = (target: Element | null | undefined) => {
    if (!target) return false
    const {top, bottom} = target.getBoundingClientRect()
    const clip = viewport().getBoundingClientRect()
    return bottom > Math.max(0, clip.top) && top < Math.min(innerHeight, clip.bottom)
  }
  let initial = true
  let edit: {before: Block[] | undefined; wasVisible: boolean} | undefined
  let pendingReveal = false
  let frame = 0
  let pressTop: number | undefined
  let keyScroll: {top: number; until: number; way: 1 | -1} | undefined
  const held = () => canvas && edit && canvas.blocks === edit.before

  // An edit is judged at the first canvas mutation after canvas.blocks changes, not a frame later: correct only while the canvas renders the new blocks in the same task that swaps canvas.blocks.
  const recordAppliedEdit = (blocks?: Block[]) => {
    if (!edit || held() || currentLine() !== line) return
    const target = row(blocks)
    if (edit.wasVisible && target && !inView(target)) pendingReveal = true
    edit = undefined
  }

  const check = () => {
    frame = 0
    if (currentLine() !== line) return
    recordAppliedEdit()
    if ((!initial && !pendingReveal) || held() || editor.querySelector(EDITOR_FOCUS)) return
    const target = row()
    pressTop = keyScroll = undefined
    if (target && !inView(target)) target.scrollIntoView({block: 'center', behavior: 'instant'})
    initial = false
    pendingReveal = false
  }
  const afterLayout = () => {
    recordAppliedEdit()
    if (!frame && (initial || pendingReveal)) frame = requestAnimationFrame(check)
  }
  const rememberWhileHeld = () => {
    if (edit && held()) edit.wasVisible = inView(row())
  }
  const onScroll = (event: Event) => {
    const port = viewport()
    if (event.target !== port) return
    const byKey = keyScroll && event.timeStamp <= keyScroll.until && Math.sign(port.scrollTop - keyScroll.top) === keyScroll.way
    if (byKey || (pressTop !== undefined && port.scrollTop !== pressTop)) cancelReveal()
    if (edit) rememberWhileHeld()
  }
  const release = () => {
    if (pressTop !== undefined && viewport().scrollTop !== pressTop) cancelReveal()
    pressTop = undefined
  }
  const onFocusOut = () => {
    rememberWhileHeld()
    afterLayout()
  }
  const cancelReveal = () => {
    initial = false
    pendingReveal = false
    if (!held()) edit = undefined
  }
  const inScrollport = (target: EventTarget | null) => target instanceof Node && viewport().contains(target)
  const onWheel = (event: WheelEvent) => {
    if (event.isTrusted && !event.defaultPrevented && !event.ctrlKey && (event.deltaX || event.deltaY) && inScrollport(event.target)) cancelReveal()
  }
  const onTouchMove = (event: TouchEvent) => {
    if (event.isTrusted && !event.defaultPrevented && event.touches.length === 1 && inScrollport(event.target)) cancelReveal()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !SCROLL_KEYS.has(event.key)) return
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.isContentEditable || target.closest(TEXT_FIELD)) {
      const way = PAGE_KEYS[event.key]
      if (way) keyScroll = {top: viewport().scrollTop, until: event.timeStamp + KEY_SCROLL_MS, way}
      return
    }
    if (event.key === ' ' && target.closest('button, summary, [role="button"], [role="checkbox"]')) return
    if (target === document.body || inScrollport(target)) cancelReveal()
  }
  const onPointerDown = (event: PointerEvent) => {
    pressTop = undefined
    if (!event.isTrusted || event.button !== 0) return
    const port = viewport()
    if (event.target !== port) return
    if (onScrollbar(port, event.clientX, event.clientY)) cancelReveal()
    else pressTop = port.scrollTop
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!(event.buttons & 1)) release()
  }
  const observer = new MutationObserver(afterLayout)
  if (canvas) observer.observe(canvas, {subtree: true, childList: true, characterData: true, attributes: true})
  const listeners = new AbortController()
  const {signal} = listeners
  document.addEventListener('scroll', onScroll, {capture: true, signal})
  document.addEventListener('wheel', onWheel, {passive: true, signal})
  document.addEventListener('touchmove', onTouchMove, {passive: true, signal})
  document.addEventListener('keydown', onKeyDown, {signal})
  document.addEventListener('pointerdown', onPointerDown, {signal})
  document.addEventListener('pointermove', onPointerMove, {passive: true, signal})
  document.addEventListener('pointerup', release, {signal})
  document.addEventListener('pointercancel', release, {signal})
  editor.addEventListener('focusout', onFocusOut, {capture: true, signal})
  afterLayout()
  return {
    beforeRemoteUpdate(blocks?: Block[]) {
      recordAppliedEdit(blocks)
      edit = {before: canvas?.blocks, wasVisible: inView(row(blocks))}
      return afterLayout
    },
    stop() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      listeners.abort()
    },
  }
}
