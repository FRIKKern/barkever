import {findLine, type Spot} from '../lib/board'
import type {CanvasElement} from '../lib/canvas-load'
import type {Block} from '../lib/model'

export const lineSelector = (spot: Spot) => `[data-bp-id="${CSS.escape(spot.block)}"] > li:nth-child(${spot.item + 1})`

const EDITOR_FOCUS = 'bp-paper-canvas :focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, [role="textbox"]:focus'

type Position = {offset: number; visible: boolean}

export function followLinkedLine(root: HTMLElement, canvas: CanvasElement | null, line: string, currentLine: () => string | undefined, readOnlyBlocks: () => Block[]) {
  const editor = root.closest('main.editor')!
  const scrollport = root.closest('.ed-scroll')!
  const row = (blocks = canvas?.blocks ?? readOnlyBlocks()) => {
    const spot = findLine(blocks, line)
    return spot && spot !== 'gone' ? (canvas ?? root.querySelector('.blocks'))?.querySelector(lineSelector(spot)) : undefined
  }
  const positionOf = (target: Element | null | undefined): Position | undefined => {
    if (!target) return
    const {top, bottom} = target.getBoundingClientRect()
    const clip = getComputedStyle(scrollport).overflowY === 'visible' ? undefined : scrollport.getBoundingClientRect()
    const visible = bottom > Math.max(0, clip?.top ?? 0) && top < Math.min(innerHeight, clip?.bottom ?? innerHeight)
    return {offset: top - root.getBoundingClientRect().top, visible}
  }
  let initial = true
  let pending: {before: Block[] | undefined; position: Position | undefined} | undefined
  let frame = 0
  const held = () => canvas && pending && canvas.blocks === pending.before

  const check = () => {
    frame = 0
    if (currentLine() !== line) return
    if (!initial && (!pending || held())) return
    const target = row()
    const next = positionOf(target)
    const before = pending?.position
    if (target && next && !next.visible && (initial || (before?.visible && before.offset !== next.offset))) {
      if (editor.querySelector(EDITOR_FOCUS)) return
      target.scrollIntoView({block: 'center', behavior: 'instant'})
    }
    initial = false
    pending = undefined
  }
  const schedule = () => {
    if (!frame && (initial || pending)) frame = requestAnimationFrame(check)
  }
  const rememberWhileHeld = () => {
    if (pending && held()) pending.position = positionOf(row())
  }
  const onFocusOut = () => {
    rememberWhileHeld()
    schedule()
  }
  const observer = new MutationObserver(schedule)
  if (canvas) {
    observer.observe(canvas, {subtree: true, childList: true, characterData: true, attributes: true})
    document.addEventListener('scroll', rememberWhileHeld, true)
  }
  editor.addEventListener('focusout', onFocusOut, true)
  schedule()
  return {
    beforeRemoteUpdate(blocks?: Block[]) {
      const position = !pending || held() ? positionOf(row(blocks)) : pending.position
      pending = {before: canvas?.blocks, position}
      return schedule
    },
    stop() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('scroll', rememberWhileHeld, true)
      editor.removeEventListener('focusout', onFocusOut, true)
    },
  }
}
