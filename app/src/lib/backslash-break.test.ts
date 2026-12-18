import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {bodyMarkdown} from './markdown-out.ts'
import {itemContent, type Block, type Inline} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const words = (md: string) =>
  fromMarkdown(md, read()).blocks.map((b) =>
    b.type === 'list' ? (b.items ?? []).map((it) => itemContent(it).map((x) => x.value).join('')) : (b.content ?? []).map((x) => x.value).join(''),
  )
const none = () => undefined

// A line that ends in an odd run of backslashes ends in a hard break, as in CommonMark: the pairs before
// the last backslash are escaped backslashes. An even run is only escaped backslashes and a soft break.
test('a line ending in an odd run of backslashes keeps the escaped ones and breaks the line', () => {
  assert.deepEqual(words('a\\\nb'), ['a\nb'])
  assert.deepEqual(words('C:\\\\\\\nnext'), ['C:\\\nnext'])
  assert.deepEqual(words('a\\\\\\\\\\\nb'), ['a\\\\\nb'])
  assert.deepEqual(words('a\\\\\nb'), ['a\\ b'])
  assert.deepEqual(words('a\\\\\\\\\nb'), ['a\\\\ b'])
  assert.deepEqual(words('- C:\\\\\\\n  next'), [['C:\\\nnext']])
})

test('text that ends in a backslash before a line break comes back the same after export and import', () => {
  for (const value of ['C:\\\nnext', 'one\\\\\ntwo', 'a\\\nb\\\nc']) {
    const blocks: Block[] = [{id: 'p', type: 'paragraph', content: [text(value)]}]
    assert.deepEqual(words(bodyMarkdown(blocks, none)), [value], JSON.stringify(value))
    const list: Block[] = [{id: 'l', type: 'list', items: [{content: [text(value)]}]}]
    assert.deepEqual(words(bodyMarkdown(list, none)), [[value]], JSON.stringify(value))
  }
})
