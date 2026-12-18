import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {bodyMarkdown} from './markdown-out.ts'
import {blockText, type Block, type Inline} from './model.ts'

const none = () => undefined
const text = (value: string): Inline => ({type: 'text', value})
const back = (content: Inline[]) => {
  const blocks: Block[] = [{id: 'p', type: 'paragraph', content}]
  let n = 0
  const [p, ...more] = fromMarkdown(bodyMarkdown(blocks, none), {fallback: 'F', id: () => `b${++n}`, resolve: none}).blocks
  assert.equal(more.length, 0)
  return {words: blockText(p), content: p.content}
}

// A run of * or ` is read whole, so two spans of one mark side by side must not go out as *a**b* or `a``b`.
test('two code spans side by side come back as their words, with no ticks between them', () => {
  assert.equal(bodyMarkdown([{id: 'p', type: 'paragraph', content: [{type: 'code', value: 'npm'}, {type: 'code', value: ' test'}]}], none), '`npm test`')
  assert.deepEqual(back([text('Run '), {type: 'code', value: 'npm'}, {type: 'code', value: ' test'}, text(' now')]).content, [text('Run '), {type: 'code', value: 'npm test'}, text(' now')])
  assert.equal(back([{type: 'code', value: 'a`'}, {type: 'code', children: [text('b')]}]).words, 'a`b')
})

test('two bold or italic spans side by side come back marked, with no stars between them', () => {
  for (const type of ['strong', 'em', 'strikethrough']) {
    const got = back([text('x '), {type, children: [text('Buy')]}, {type, value: 'rope'}, text(' y')])
    assert.equal(got.words, 'x Buyrope y', type)
    assert.deepEqual(got.content, [text('x '), {type, children: [text('Buyrope')]}, text(' y')], type)
  }
  const nested = back([{type: 'strong', children: [text('a '), {type: 'em', children: [text('b')]}]}, {type: 'strong', children: [{type: 'em', children: [text('c')]}]}])
  assert.equal(nested.words, 'a bc')
})
