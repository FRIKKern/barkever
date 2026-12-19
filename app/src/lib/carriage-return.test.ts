import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {blockText, titleIn, type Block, type Note} from './model.ts'

// Text pasted from Windows or old Mac files, or written by another Barkpark client, can break its lines with \r\n or a lone \r.
const note = (title: string, blocks: Block[]): Note => ({id: 'n', title, notebook: 'nb', tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
const words = (value: string) => [{type: 'text', value}]

const back = (n: Note) => {
  let k = 0
  const md = toMarkdown(n, {title: titleIn(new Map())})
  return {md, ...fromMarkdown(md, {fallback: 'Imported', id: () => `b${++k}`, resolve: () => undefined})}
}

test('a title holding a carriage return comes back whole as the title, with no stray paragraph', () => {
  for (const title of ['Plan\rB', 'Plan\r\nB']) {
    const {md, title: got, blocks} = back(note(title, []))
    assert.equal(got, 'Plan B', md)
    assert.deepEqual(blocks.map(blockText), [], md)
  }
})

test('a heading holding a carriage return stays one heading', () => {
  for (const value of ['Before\rwe sail', 'Before\r\nwe sail']) {
    const {md, blocks} = back(note('Boat', [{id: 'h', type: 'heading', level: 2, content: words(value)}]))
    assert.deepEqual(blocks.map((b) => [b.type, blockText(b)]), [['heading', 'Before we sail']], md)
  }
})

test('a carriage return in a paragraph or list item comes back as one line break, with no space left before it', () => {
  for (const value of ['Buy rope\rand chain', 'Buy rope\r\nand chain']) {
    const {md, blocks} = back(note('Boat', [{id: 'p', type: 'paragraph', content: words(value)}]))
    assert.deepEqual(blocks.map((b) => [b.type, blockText(b)]), [['paragraph', 'Buy rope\nand chain']], md)
    const list = back(note('Boat', [{id: 'l', type: 'list', ordered: false, items: [{content: words(value)}, {content: words('Oil the hinge')}]}]))
    assert.deepEqual(list.blocks.map((b) => [b.type, blockText(b)]), [['list', 'Buy rope\nand chain · Oil the hinge']], list.md)
  }
})
