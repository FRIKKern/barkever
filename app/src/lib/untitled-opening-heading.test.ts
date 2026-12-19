import {test} from 'node:test'
import assert from 'node:assert/strict'
import {toMarkdown} from './markdown-out.ts'
import {fromMarkdown} from './markdown-in.ts'
import type {Block, Inline, Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const note = (title: string, blocks: Block[], tags: string[] = []): Note => ({id: 'u', title, notebook: 'nb', tags, blocks, links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const title = () => undefined
const noIds = (blocks: Block[]) => blocks.map(({id: _, ...b}) => b)
const read = (fallback = '') => ({fallback, id: () => 'x', resolve: () => undefined})

// Import takes a level-1 heading on the first line as the title (fromMarkdown in markdown-in.ts). A note with no title
// whose body opens with one must not come back titled by it, with that heading gone from the body.
test('an untitled note that opens with a level-1 heading comes back untitled, the heading still in its body', () => {
  const words = ['Chapter one', 'Plan #', '#harbour', '    Indented', '- not a list', '*draft* notes']
  for (const tags of [[], ['boat']]) {
    for (const w of words) {
      const blocks: Block[] = [
        {id: 'h', type: 'heading', level: 1, content: [text(w)]},
        {id: 'p', type: 'paragraph', content: [text('Words')]},
      ]
      const md = toMarkdown(note('', blocks, tags), {title})
      const back = fromMarkdown(md, read())
      assert.equal(back.title, '', md)
      assert.deepEqual(back.tags, tags, md)
      assert.deepEqual(noIds(back.blocks), [{type: 'heading', level: 1, content: [text(w.trimStart())]}, {type: 'paragraph', content: [text('Words')]}], md)
    }
  }
})

test('a titled note keeps its # title line, and its own level-1 headings stay # lines', () => {
  const blocks: Block[] = [{id: 'h', type: 'heading', level: 1, content: [text('Chapter one')]}]
  const md = toMarkdown(note('Boat plan', blocks), {title})
  assert.equal(md, '# Boat plan\n\n# Chapter one\n')
  const back = fromMarkdown(md, read())
  assert.equal(back.title, 'Boat plan')
  assert.deepEqual(noIds(back.blocks), noIds(blocks))
})

test('an untitled note that opens with a lower heading or a divider is written as before', () => {
  assert.equal(toMarkdown(note('', [{id: 'h', type: 'heading', level: 2, content: [text('Sub')]}]), {title}), '## Sub\n')
  assert.equal(toMarkdown(note('', [{id: 'd', type: 'divider'}, {id: 'h', type: 'heading', level: 1, content: [text('Later')]}]), {title}), '***\n\n# Later\n')
})
