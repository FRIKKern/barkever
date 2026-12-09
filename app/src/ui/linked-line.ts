import {findLine, type Spot} from '../lib/board'
import type {CanvasElement} from '../lib/canvas-load'
import type {Block} from '../lib/model'

export const lineSelector = (spot: Spot) => `[data-bp-id="${CSS.escape(spot.block)}"] > li:nth-child(${spot.item + 1})`

const EDITOR_FOCUS = 'bp-paper-canvas :focus, input:focus, textarea:focus, select:focus, [contenteditable]:focus, [role="textbox"]:focus'

function reveal(row: Element, scrollport: Element) {
  const {top, bottom} = row.getBoundingClientRect()
  const clip = getComputedStyle(scrollport).overflowY === 'visible' ? undefined : scrollport.getBoundingClientRect()
  if (bottom <= Math.max(0, clip?.top ?? 0) || top >= Math.min(innerHeight, clip?.bottom ?? innerHeight)) {
    row.scrollIntoView({block: 'center', behavior: 'instant'})
  }
}

export function followLinkedLine(root: HTMLElement, canvas: CanvasElement | null, line: string, currentLine: () => string | undefined, readOnlyBlocks: () => Block[]) {
  const editor = root.closest('main.editor')!
  const scrollport = root.closest('.ed-scroll')!
  const row = () => {
    const spot = findLine(canvas?.blocks ?? readOnlyBlocks(), line)
    return spot && spot !== 'gone' ? (canvas ?? root.querySelector('.blocks'))?.querySelector(lineSelector(spot)) : undefined
  }
  const offset = (target: Element | null | undefined) => target ? target.getBoundingClientRect().top - root.getBoundingClientRect().top : undefined
  let lastOffset: number | undefined
  let initial = true
  let pending: {before: Block[] | undefined} | undefined
  let frame = 0

  const check = () => {
    frame = 0
    if (currentLine() !== line || editor.querySelector(EDITOR_FOCUS)) return
    if (!initial && (!pending || (canvas && canvas.blocks === pending.before))) return
    const target = row()
    const nextOffset = offset(target)
    if (target && (initial || lastOffset !== nextOffset)) reveal(target, scrollport)
    lastOffset = nextOffset
    initial = false
    pending = undefined
  }
  const schedule = () => {
    if (!frame && (initial || pending)) frame = requestAnimationFrame(check)
  }
  const observer = new MutationObserver(schedule)
  if (canvas) observer.observe(canvas, {subtree: true, childList: true, characterData: true, attributes: true})
  editor.addEventListener('focusout', schedule)
  schedule()
  return {
    beforeRemoteUpdate() {
      if (canvas && !pending) lastOffset = offset(row())
      pending = {before: canvas?.blocks}
      schedule()
    },
    stop() {
      cancelAnimationFrame(frame)
      observer.disconnect()
      editor.removeEventListener('focusout', schedule)
    },
  }
}
