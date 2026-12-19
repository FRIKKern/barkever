import {holdsNothing, type Block} from './model.ts'

type FocusCanvas = {
  focusSelection?: () => boolean
  querySelector: (selector: string) => {focus: () => void} | null
}

export function focusCanvas(canvas: FocusCanvas | null): boolean | void {
  if (typeof canvas?.focusSelection === 'function') return canvas.focusSelection()
  canvas?.querySelector('.ProseMirror')?.focus()
}

export function typeHeld(held: string) {
  held.split('\n').forEach((line, i) => {
    if (i) document.execCommand('insertParagraph')
    if (line) document.execCommand('insertText', false, line)
  })
}

// The bullet is optional: the Tasks board tells people to start a line with [ ] and a space (summary in board.ts).
// Lines are split at \n only, so a line can still hold a U+2028 some Mac apps paste as a break: s lets . read past it.
const TASK = /^\s*(?:[-*+]\s+)?\[([ xX])\]\s+(\S.*)$/s
const BULLET = /^\s*[-*+]\s+(\S.*)$/s
const NUMBER = /^\s*(\d{1,9})[.)]\s+(\S.*)$/s

type Line = {text: string; kind?: 'task' | 'bullet' | 'ordered'; start?: number; checked?: boolean}

function lineOf(text: string): Line {
  const task = TASK.exec(text)
  if (task) return {text: task[2], kind: 'task', checked: task[1] !== ' '}
  const bullet = BULLET.exec(text)
  if (bullet) return {text: bullet[1], kind: 'bullet'}
  const number = NUMBER.exec(text)
  if (number) return {text: number[2], kind: 'ordered', start: Number(number[1])}
  return {text}
}

const said = (value: string) => [{type: 'text', value}]

function heldLines(held: string): Block[] {
  const out: Block[] = []
  let open: {kind: string; block: Block} | undefined
  for (const line of held.split('\n').filter((l) => l.trim()).map(lineOf)) {
    if (!line.kind) {
      open = undefined
      out.push({id: crypto.randomUUID(), type: 'paragraph', content: said(line.text)})
      continue
    }
    if (open?.kind !== line.kind) {
      const block: Block = {id: crypto.randomUUID(), type: 'list', ordered: line.kind === 'ordered', ...(line.kind === 'task' && {task: true}), ...(line.kind === 'ordered' && line.start !== 1 && {start: line.start}), items: []}
      open = {kind: line.kind, block}
      out.push(block)
    }
    open.block.items!.push({content: said(line.text), ...(line.kind === 'task' && {checked: !!line.checked})})
  }
  return out
}

export const heldBlocks = (held: string, blocks: Block[]): Block[] => [...heldLines(held), ...blocks.filter((b, i) => i > 0 || !holdsNothing(b))]
