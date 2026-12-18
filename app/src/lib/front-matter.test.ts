import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {blockText, titleIn, type Block, type Inline, type Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const read = (fallback = ''): Read => {
  let n = 0
  return {fallback, id: () => `b${++n}`, resolve: () => undefined}
}
const shape = (blocks: Block[]) => blocks.map((b) => (b.type === 'divider' ? '---' : blockText(b)))

// A note with no title, tags or notebook writes no front matter, so a body that opens with a divider starts the file with
// *** rather than ---, which import would read as front matter. A --- file from elsewhere still keeps its words.
test('a file that opens with a divider keeps the words before the next divider', () => {
  const n: Note = {id: 'n', title: '', notebook: null, tags: [], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0, blocks: [
    {id: 'd1', type: 'divider'},
    {id: 'p1', type: 'paragraph', content: [text('Pack the rope')]},
    {id: 'd2', type: 'divider'},
    {id: 'p2', type: 'paragraph', content: [text('Check the tide')]},
  ]}
  const md = toMarkdown(n, {title: titleIn(new Map())})
  assert.ok(md.startsWith('***\n'))
  const back = fromMarkdown(md, read())
  assert.deepEqual(shape(back.blocks), ['---', 'Pack the rope', '---', 'Check the tide'])
  assert.deepEqual(back.tags, [])
  assert.deepEqual(shape(fromMarkdown('---\nFirst words\nrun on\n...\nAfter', read()).blocks), ['---', 'First words run on ... After'])
})

test('front matter with keys, lists, comments and blank rows is still read and dropped', () => {
  const md = '---\n# exported\ntitle: Pier\ntags:\n  - rope\n  - "#tide"\n\nnotebook: "Harbour / Boats"\nextra:\n  nested: yes\n---\n# Pier\nWords'
  const back = fromMarkdown(md, read())
  assert.equal(back.title, 'Pier')
  assert.deepEqual(back.tags, ['rope', 'tide'])
  assert.deepEqual(shape(back.blocks), ['Words'])
  assert.deepEqual(shape(fromMarkdown('---\n---\nWords', read()).blocks), ['Words'])
})

test('a tags value that is one quoted string is split at its commas, with no quote left on a tag', () => {
  const tags = (front: string) => fromMarkdown(`---\n${front}\n---\nx`, read()).tags
  assert.deepEqual(tags('tags: "work, home"'), ['work', 'home'])
  assert.deepEqual(tags("tags: 'work, #home'"), ['work', 'home'])
  assert.deepEqual(tags('tags:\n  - "rope, tide"\n  - pier'), ['rope', 'tide', 'pier'])
  assert.deepEqual(tags("tags: 'rock''n''roll'"), ["rock'n'roll"])
  assert.deepEqual(tags("tags: ['rock''n''roll', pier]"), ["rock'n'roll", 'pier'])
  assert.deepEqual(tags('tags: ["a, b", "c"]'), ['a, b', 'c'])
  assert.deepEqual(tags('tags: [rope, "tide"]'), ['rope', 'tide'])
  assert.deepEqual(tags('tags: rope, #tide'), ['rope', 'tide'])
})
