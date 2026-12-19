import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {bodyMarkdown} from './markdown-out.ts'
import {itemContent, type Block} from './model.ts'

const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const words = (value: string) => ({content: [{type: 'text', value}]})
const list = (id: string, values: string[], more: Partial<Block> = {}): Block => ({id, type: 'list', ...more, items: values.map(words)})
const lists = (md: string) =>
  fromMarkdown(md, read()).blocks.map((b) => ({ordered: !!b.ordered, task: !!b.task, start: b.start ?? 1, items: (b.items ?? []).map((it) => itemContent(it).map((x) => x.value).join(''))}))

// Markdown runs two lists of one kind into one, blank line or not, unless the second changes its bullet or the mark
// after its numbers (CommonMark 5.3). A note can hold two lists in a row, as when an empty line was left between them.
test('two lists of one kind in a row come back as two lists after export and import', () => {
  const shapes: [string, Partial<Block>][] = [['bullet', {}], ['numbered', {ordered: true}], ['checklist', {task: true}]]
  for (const [kind, more] of shapes) {
    const blocks = [list('one', ['rope', 'chain'], more), {id: 'gap', type: 'paragraph', content: []}, list('two', ['tar'], more), list('three', ['net'], more)]
    const back = lists(bodyMarkdown(blocks, () => undefined))
    assert.deepEqual(back.map((l) => l.items), [['rope', 'chain'], ['tar'], ['net']], kind)
    assert.ok(back.every((l) => l.ordered === !!more.ordered && l.task === !!more.task && l.start === 1), kind)
  }
})

test('a numbered list right after another keeps its own start number', () => {
  const blocks = [list('one', ['rope', 'chain'], {ordered: true}), list('two', ['tar', 'net'], {ordered: true, start: 7})]
  assert.deepEqual(lists(bodyMarkdown(blocks, () => undefined)).map(({start, items}) => ({start, items})), [{start: 1, items: ['rope', 'chain']}, {start: 7, items: ['tar', 'net']}])
})

test('a new bullet or number mark starts a new list on import, and the same mark goes on with it', () => {
  assert.deepEqual(lists('- a\n- b\n* c\n+ d').map((l) => l.items), [['a', 'b'], ['c'], ['d']])
  assert.deepEqual(lists('1. a\n2. b\n3) c').map((l) => l.items), [['a', 'b'], ['c']])
  assert.deepEqual(lists('- [ ] a\n\n* [x] b').map((l) => l.items), [['a'], ['b']])
  assert.deepEqual(lists('* a\n\n* b\n  - c').map((l) => l.items), [['a', 'b']])
})
