import {test} from 'node:test'
import assert from 'node:assert/strict'
import {toMarkdown} from './markdown-out.ts'
import {fromMarkdown} from './markdown-in.ts'
import type {Block, Inline, Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const note = (blocks: Block[]): Note => ({id: 'n', title: 'Shell tips', notebook: 'nb', tags: [], blocks, links: [], updatedAt: '2026-12-01', rev: 'r', conflicts: [], gen: 0})
const read = (md: string) => {
  let n = 0
  return fromMarkdown(md, {fallback: '', id: () => `b${++n}`, resolve: () => undefined}).blocks.map(({id, ...b}) => b)
}

// Code holding two backticks in a row is written between three, so a paragraph that opens with it starts with ```.
// A backtick fence's line holds no other backtick (CommonMark 4.5), so that line is words, not a code block taking the rest of the note.
test('a paragraph that opens with code holding `` comes back as that paragraph, and the note after it stays words', () => {
  const blocks: Block[] = [
    {id: 'p', type: 'paragraph', content: [{type: 'code', value: 'echo ``'}, text(' runs nothing')]},
    {id: 'q', type: 'paragraph', content: [{type: 'code', value: '``'}]},
    {id: 'r', type: 'paragraph', content: [text('Keep this line')]},
  ]
  const md = toMarkdown(note(blocks), {title: () => undefined})
  assert.ok(md.includes('\n``` echo `` ``` runs nothing\n\n``` `` ```\n'), md)
  assert.deepEqual(read(md), blocks.map(({id, ...b}) => b))
})

test('a line of ``` or ~~~ and a language still opens a code block that keeps the backticks inside it', () => {
  assert.deepEqual(read('```sh\necho ``\n```\n\nAfter\n'), [
    {type: 'code', lang: 'sh', value: 'echo ``'},
    {type: 'paragraph', content: [text('After')]},
  ])
  assert.deepEqual(read('~~~\n```a``b```\n~~~\n'), [{type: 'code', value: '```a``b```'}])
})
