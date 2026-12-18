import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {bodyMarkdown} from './markdown-out.ts'
import {blockText, type Block} from './model.ts'

const none = () => undefined
const back = (blocks: Block[]) => {
  let n = 0
  return fromMarkdown(bodyMarkdown(blocks, none), {fallback: 'F', id: () => `b${++n}`, resolve: none}).blocks.map((b) => [b.type, blockText(b)])
}

// Export leaves off a break that ends the text. The line it leaves last may then be a lone -, +, =, # or 1., which import reads as
// a list, a heading or a heading underline unless it is escaped, so the escape is chosen for the line as it goes out.
test('a lone marker before a break that ends the text comes back as words', () => {
  for (const [value, kept] of [
    ['-\n', '-'],
    ['+\n', '+'],
    ['#\n', '#'],
    ['1.\n', '1.'],
    ['Buy rope\n-\n', 'Buy rope\n-'],
    ['Buy rope\n=\n', 'Buy rope\n='],
    ['Buy rope\n##\n', 'Buy rope\n##'],
  ]) {
    const said = (type: string): Block[] => [
      type === 'list' ? {id: 'l', type: 'list', items: [{content: [{type: 'text', value}]}]} : {id: 'p', type: 'paragraph', content: [{type: 'text', value}]},
    ]
    assert.deepEqual(back(said('paragraph')), [['paragraph', kept]], JSON.stringify(value))
    assert.deepEqual(back(said('list')), [['list', kept]], JSON.stringify(value))
  }
})
