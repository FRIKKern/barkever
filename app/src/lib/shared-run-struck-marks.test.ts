import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Block, Inline, Note} from './model.ts'

// Bold that opens with italic goes out opening with one run of ***, and the rest of that run stays open once the italic
// closes. Italic set at the start of struck-through or underlined words in that bold follows ~~ or <u>, and a * between
// that punctuation and punctuation can close as well as open, so it closed the bold instead: bold “*Note* ~~*(old)*~~” as
// ***Note* ~~*(old)*~~** came back as italic in italic with ~~ and ** left in the words.
const text = (value: string): Inline => ({type: 'text', value})
const mark = (type: string, ...children: Inline[]): Inline => ({type, children})
const read: Read = {fallback: 'F', id: () => 'b', resolve: () => undefined}
const note = (content: Inline[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content} as Block], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const md = (content: Inline[]) => toMarkdown(note(content), {title: () => undefined})
const back = (content: Inline[]) => fromMarkdown(md(content), read).blocks[0].content

test('bold that opens with italic keeps struck-through or underlined italic that starts with punctuation', () => {
  const cases: Inline[][] = [
    [mark('strong', mark('em', text('Note')), text(' '), mark('strikethrough', mark('em', text('(old)'))))],
    [mark('strong', mark('em', text('Note')), mark('strikethrough', mark('em', text('(old)'))))],
    [mark('strong', mark('em', text('Note')), mark('strikethrough', mark('em', text('.'))))],
    [mark('strong', mark('em', text('Plan')), text(' '), mark('underline', mark('em', text('"draft"'))), text(' now'))],
    [mark('em', mark('strong', text('Note')), mark('strikethrough', mark('strong', text(')'))))],
  ]
  for (const content of cases) assert.deepEqual(back(content), content, md(content))
})

test('only the mark that would close the shared run goes out as a tag; the struck-through words keep their ~~', () => {
  assert.equal(md([mark('strong', mark('em', text('Note')), text(' '), mark('strikethrough', mark('em', text('(old)'))))]), '# T\n\n***Note* ~~<em>(old)</em>~~**\n')
  assert.equal(md([mark('strong', mark('em', text('Note')), text(' '), mark('strikethrough', mark('em', text('old'))))]), '# T\n\n***Note* ~~*old*~~**\n')
  assert.equal(md([mark('strikethrough', mark('em', text('(old)')))]), '# T\n\n~~*(old)*~~\n')
})
