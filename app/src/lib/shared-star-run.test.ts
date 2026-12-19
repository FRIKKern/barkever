import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Block, Inline, Note} from './model.ts'

// Bold that opens with italic goes out opening with one run of ***. Once the italic closes, the rest of that run is still
// open, and Markdown pairs a run of * set inside a word (which can close as well as open) with it: bold “*Important:* re*read*
// this” as ***Important:* re*read* this** came back as italic in italic with a stray ** in the words.
const text = (value: string): Inline => ({type: 'text', value})
const mark = (type: string, ...children: Inline[]): Inline => ({type, children})
const read: Read = {fallback: 'F', id: () => 'b', resolve: () => undefined}
const note = (content: Inline[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content} as Block], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const md = (content: Inline[]) => toMarkdown(note(content), {title: () => undefined})
const back = (content: Inline[]) => fromMarkdown(md(content), read).blocks[0].content

test('bold that opens with italic and holds italic inside a word comes back as it went out', () => {
  const cases: Inline[][] = [
    [mark('strong', mark('em', text('Important:')), text(' re'), mark('em', text('read')), text(' this'))],
    [mark('strong', mark('em', text('a')), text(' b'), mark('em', text('c')))],
    [mark('strong', mark('em', text('Mon')), text(' to Fri'), mark('strikethrough', text('day '), mark('em', text('night'))))],
    [text('Plan: '), mark('strong', mark('em', text('one')), text(', two'), mark('em', text('three'))), text('.')],
  ]
  for (const content of cases) assert.deepEqual(back(content), content, md(content))
})

test('italic that opens with bold and holds bold inside a word comes back as it went out', () => {
  const content = [mark('em', mark('strong', text('Note')), text(' re'), mark('strong', text('read')), text(' this'))]
  assert.deepEqual(back(content), content, md(content))
})

test('only the mark that would pair wrongly goes out as a tag; the rest stay runs of *', () => {
  assert.equal(md([mark('strong', mark('em', text('a')), text(' b'), mark('em', text('c')))]), '# T\n\n***a* b<em>c</em>**\n')
  assert.equal(md([mark('strong', text('x '), mark('em', text('a')), text('b'), mark('em', text('c')))]), '# T\n\n**x *a*b*c***\n')
  assert.equal(md([text('x'), mark('em', text('a')), text('b'), mark('em', text('c'))]), '# T\n\nx*a*b*c*\n')
  assert.equal(md([mark('strong', mark('em', text('a')), text(' '), mark('em', text('c')))]), '# T\n\n***a* *c***\n')
})
