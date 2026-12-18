import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {blockText, itemText, titleIn, type Block, type Note} from './model.ts'

// Some Mac apps write a line break inside a paragraph as U+2028, so pasted or imported text can carry one.
const LS = '\u2028'

const read = (md: string) => {
  let n = 0
  return fromMarkdown(md, {fallback: 'Imported', id: () => `b${++n}`, resolve: () => undefined}).blocks
}

test('a list item holding a line separator imports as a list item, not as a paragraph', () => {
  const [list] = read(`- Buy rope${LS}and chain\n- Oil the hinge\n`)
  assert.equal(list.type, 'list')
  assert.equal(list.ordered, false)
  assert.deepEqual(list.items!.map((it) => itemText(it, () => undefined)), [`Buy rope${LS}and chain`, 'Oil the hinge'])
})

test('a numbered item holding a line separator keeps its number', () => {
  const [list] = read(`3. Lock the shed${LS}before dark\n`)
  assert.equal(list.type, 'list')
  assert.equal(list.ordered, true)
  assert.equal(list.start, 3)
})

test('a checklist line holding a line separator stays a task with its tick', () => {
  const [list] = read(`- [x] Call the harbour${LS}about the mooring\n- [ ] Paint the hull\n`)
  assert.equal(list.type, 'list')
  assert.equal(list.task, true)
  assert.deepEqual(
    list.items!.map((it) => [itemText(it, () => undefined), typeof it === 'object' && !Array.isArray(it) && it.checked === true]),
    [
      [`Call the harbour${LS}about the mooring`, true],
      ['Paint the hull', false],
    ],
  )
})

test('a checklist with a line separator in an item survives an export and import', () => {
  const tasks: Block = {id: 't', type: 'list', task: true, items: [{content: [{type: 'text', value: `Fix the gate${LS}and the latch`}], checked: false}]}
  const note: Note = {id: 'n', title: 'Weekend', notebook: 'nb', tags: [], blocks: [tasks], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0}
  const [back] = read(toMarkdown(note, {title: titleIn(new Map())}))
  assert.equal(back.type, 'list')
  assert.equal(back.task, true)
  assert.equal(blockText(back), `Fix the gate${LS}and the latch`)
})
