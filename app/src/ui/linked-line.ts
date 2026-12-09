// An applied edit queues a reveal when it moves a visible row offscreen.
// It stays queued across edits and layout changes until a user scroll gesture cancels it.
// Once editing focus releases the reveal, scroll if the row is still offscreen and clear the flag.
import {findLine, type Spot} from '../lib/board'
import type {CanvasElement} from '../lib/canvas-load'
import type {Block} from '../lib/model'

export const lineSelector = (spot: Spot) => `[data-bp-id="${CSS.escape(spot.block)}"] > li:nth-child(${spot.item + 1})`

const EDITOR_FOCUS = 'bp-paper-canvas :focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, [role="textbox"]:focus'
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '])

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
    return spot && spot !== 'gone' ? (canvas ?? root.querySelector('.blocks'))?.querySelector(lineSelector(spot)) : undefined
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
  const held = () => canvas && edit && canvas.blocks === edit.before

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
    if (edit && event.target === viewport()) rememberWhileHeld()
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
    if (!(target instanceof HTMLElement) || target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]')) return
    if (event.key === ' ' && target.closest('button, summary, [role="button"], [role="checkbox"]')) return
    if (target === document.body || inScrollport(target)) cancelReveal()
  }
  const onPointerDown = (event: PointerEvent) => {
    if (!event.isTrusted || event.button !== 0) return
    const port = viewport()
    if (event.target === port && onScrollbar(port, event.clientX, event.clientY)) cancelReveal()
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
