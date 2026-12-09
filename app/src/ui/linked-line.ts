import {findLine, type Spot} from '../lib/board'
import type {CanvasElement} from '../lib/canvas-load'
import type {Block} from '../lib/model'

export const lineSelector = (spot: Spot) => `[data-bp-id="${CSS.escape(spot.block)}"] > li:nth-child(${spot.item + 1})`

const EDITOR_FOCUS = 'bp-paper-canvas :focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, [role="textbox"]:focus'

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
  let pending: {before: Block[] | undefined; wasVisible: boolean; appliedScrollTop?: number} | undefined
  let frame = 0
  const held = () => canvas && pending && canvas.blocks === pending.before
  const scrolledSinceApply = () => pending?.appliedScrollTop !== undefined && viewport().scrollTop !== pending.appliedScrollTop

  const check = () => {
    frame = 0
    if (currentLine() !== line) return
    if (scrolledSinceApply()) pending = undefined
    if (!initial && (!pending || held())) return
    const target = row()
    if (target && (initial || pending?.wasVisible) && !inView(target)) {
      if (editor.querySelector(EDITOR_FOCUS)) return
      target.scrollIntoView({block: 'center', behavior: 'instant'})
    }
    initial = false
    pending = undefined
  }
  const schedule = () => {
    if (pending && !held()) pending.appliedScrollTop ??= viewport().scrollTop
    if (!frame && (initial || pending)) frame = requestAnimationFrame(check)
  }
  const rememberWhileHeld = () => {
    if (pending && held()) pending.wasVisible = inView(row())
  }
  const onScroll = (event: Event) => {
    if (!pending || event.target !== viewport()) return
    if (scrolledSinceApply()) pending = undefined
    else rememberWhileHeld()
  }
  const onFocusOut = () => {
    rememberWhileHeld()
    schedule()
  }
  const observer = new MutationObserver(schedule)
  if (canvas) observer.observe(canvas, {subtree: true, childList: true, characterData: true, attributes: true})
  document.addEventListener('scroll', onScroll, true)
  editor.addEventListener('focusout', onFocusOut, true)
  schedule()
  return {
    beforeRemoteUpdate(blocks?: Block[]) {
      pending = {before: canvas?.blocks, wasVisible: inView(row(blocks))}
      return schedule
    },
    stop() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('scroll', onScroll, true)
      editor.removeEventListener('focusout', onFocusOut, true)
    },
  }
}
