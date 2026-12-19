import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {titleIn, type Block, type Note} from './model.ts'

// Alt text pasted from another app, or written by another Barkpark client, can hold a line break. Import reads an image
// from its own line only, so a break written into the alt split the line and the image came back as a link.
const note = (blocks: Block[]): Note => ({id: 'n', title: 'Boat', notebook: 'nb', tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
const image = (alt: string): Block => ({id: 'i', type: 'image', src: 'https://example.com/pier.png', alt})

const back = (blocks: Block[]) => {
  let k = 0
  const md = toMarkdown(note(blocks), {title: titleIn(new Map())})
  return {md, ...fromMarkdown(md, {fallback: 'Imported', id: () => `b${++k}`, resolve: () => undefined})}
}

const shape = (b: Block) => (b.type === 'image' ? ['image', b.src, b.alt] : [b.type])

test('an image whose alt text holds a line break comes back as that image, the break read as a space', () => {
  for (const alt of ['Pier at\ndawn', 'Pier at\r\ndawn', 'Pier at\rdawn']) {
    const {md, blocks} = back([image(alt)])
    assert.deepEqual(blocks.map(shape), [['image', 'https://example.com/pier.png', 'Pier at dawn']], md)
  }
})

test('an image with a broken alt keeps the blocks round it apart, in a list item too', () => {
  const words = (value: string) => [{type: 'text', value}]
  const {md, blocks} = back([{id: 'p', type: 'paragraph', content: words('Before')}, image('Pier\n\nat dawn'), {id: 'q', type: 'paragraph', content: words('After')}])
  assert.deepEqual(blocks.map(shape), [['paragraph'], ['image', 'https://example.com/pier.png', 'Pier at dawn'], ['paragraph']], md)
  const list = back([{id: 'l', type: 'list', ordered: false, items: [{content: words('Shots'), children: [image('Pier at\ndawn')]}]}])
  const kids = (list.blocks[0].items?.[0] as {children?: Block[]}).children ?? []
  assert.deepEqual(kids.map(shape), [['image', 'https://example.com/pier.png', 'Pier at dawn']], list.md)
})

test('alt text with no break is written as before', () => {
  assert.match(back([image('Pier at dawn')]).md, /^!\[Pier at dawn\]\(https:\/\/example\.com\/pier\.png\)$/m)
})
