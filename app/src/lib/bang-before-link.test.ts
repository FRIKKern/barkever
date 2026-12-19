import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {titleIn, type Block, type Inline, type Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const link = (href: string, words: string): Inline => ({type: 'link', href, children: [text(words)]}) as Inline
const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const note = (blocks: Block[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
const out = (blocks: Block[]) => toMarkdown(note(blocks), {title: titleIn(new Map())})
const back = (blocks: Block[]) => fromMarkdown(out(blocks), read()).blocks
const dock = link('https://example.com/dock', 'the dock')

// Markdown reads ! right before [words](address) as an image, so words that end in ! just before a link would export
// as a picture in other apps and come back here without their !.
test('a ! that ends the words before a link goes out escaped, not as an image', () => {
  assert.equal(out([{id: 'p', type: 'paragraph', content: [text('Wow!'), dock]}]), '# T\n\nWow\\![the dock](https://example.com/dock)\n')
})

test('words ending in ! before a link come back with the ! after export and import', () => {
  assert.deepEqual(back([{id: 'p', type: 'paragraph', content: [text('Wow!'), dock, text(' now')]}])[0].content, [text('Wow!'), dock, text(' now')])
  const [list] = back([{id: 'l', type: 'list', items: [{content: [text('Look!'), dock]}]}])
  assert.deepEqual((list.items![0] as {content: Inline[]}).content, [text('Look!'), dock])
  // The ! after an escaped backslash is unescaped too, so it is escaped the same way.
  assert.deepEqual(back([{id: 'p', type: 'paragraph', content: [text('a\\!'), dock]}])[0].content, [text('a\\!'), dock])
})

test('a paragraph of a lone ! and a link stays a paragraph, not an image', () => {
  const [p] = back([{id: 'p', type: 'paragraph', content: [text('!'), dock]}])
  assert.equal(p.type, 'paragraph')
  assert.deepEqual(p.content, [text('!'), dock])
})

test('a ! before a [[link]] goes out escaped, as some apps read ![[…]] as an embed', () => {
  const md = out([{id: 'p', type: 'paragraph', content: [text('See!'), {type: 'wikilink', target: 'Pier walk', children: [text('Pier walk')]}]}])
  assert.equal(md, '# T\n\nSee\\![[Pier walk]]\n')
  assert.deepEqual(fromMarkdown(md, read()).blocks[0].content, [text('See!'), {type: 'wikilink', target: 'Pier walk', children: [text('Pier walk')]}])
})

test('a ! not right before a link goes out as it is', () => {
  assert.equal(out([{id: 'p', type: 'paragraph', content: [text('Wow! '), dock]}]), '# T\n\nWow! [the dock](https://example.com/dock)\n')
  assert.deepEqual(back([{id: 'p', type: 'paragraph', content: [text('Done!')]}])[0].content, [text('Done!')])
})
