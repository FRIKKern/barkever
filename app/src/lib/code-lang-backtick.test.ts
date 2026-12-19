import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {blockText, codeOf, type Block, type Note} from './model.ts'

// A code block's language is any string Barkpark stores. A backtick fence's line holds no other backtick (CommonMark 4.5),
// so a language holding one cannot follow ```: that line reads as words, and the closing ``` opens a code block that
// takes in the rest of the note. Such a language goes out on a ~~~ fence, whose line may hold backticks.
const note = (blocks: Block[]): Note => ({id: 'n', title: 'Build', notebook: 'nb', tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})

const back = (blocks: Block[]) => {
  let k = 0
  const md = toMarkdown(note(blocks), {title: () => undefined})
  return {md, blocks: fromMarkdown(md, {fallback: 'Imported', id: () => `b${++k}`, resolve: () => undefined}).blocks}
}

const shape = (blocks: Block[]) => blocks.map((b) => (b.type === 'code' ? ['code', b.lang, codeOf(b)] : [b.type, blockText(b)]))

test('a code block whose language holds a backtick comes back as that code block, and the words after it stay words', () => {
  for (const lang of ['x`y', '`', 'a``b', '~`', 'js`']) {
    const {md, blocks} = back([
      {id: 'c', type: 'code', lang, value: 'make all\n```\n~~~ inside'},
      {id: 'p', type: 'paragraph', content: [{type: 'text', value: 'After the build'}]},
    ])
    assert.deepEqual(shape(blocks), [['code', lang, 'make all\n```\n~~~ inside'], ['paragraph', 'After the build']], md)
  }
})

test('a language with no backtick keeps its ``` fence', () => {
  const {md, blocks} = back([{id: 'c', type: 'code', lang: 'sh', value: 'ls -la'}])
  assert.equal(md, '# Build\n\n```sh\nls -la\n```\n')
  assert.deepEqual(shape(blocks), [['code', 'sh', 'ls -la']])
})
