import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Block, Inline, Note} from './model.ts'

// Italic and bold both go out as runs of *, so set right against each other their runs join into one, and Markdown judges
// that run by the characters either side of it all: italic foo. then bold bar as *foo.***bar** has its *** between . and b,
// which cannot close the italic. Each such mark must still come back marked, as a mark against words does.
const text = (value: string): Inline => ({type: 'text', value})
const mark = (type: string, value: string): Inline => ({type, children: [text(value)]})
const read: Read = {fallback: 'F', id: () => 'b', resolve: () => undefined}
const note = (content: Inline[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content} as Block], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const md = (content: Inline[]) => toMarkdown(note(content), {title: () => undefined})
const back = (content: Inline[]) => fromMarkdown(md(content), read).blocks[0].content

test('italic and bold set right against each other come back marked when an edge between them is punctuation', () => {
  const cases: Inline[][] = [
    [mark('em', 'foo.'), mark('strong', 'bar')],
    [mark('strong', 'foo'), mark('em', '(bar)')],
    [mark('em', 'foo'), mark('strong', '#bar')],
    [mark('strong', 'Note:'), mark('em', 'see below')],
    [text('Buy '), mark('em', 'rope,'), mark('strong', 'net'), text(' and tar')],
  ]
  for (const content of cases) assert.deepEqual(back(content), content, md(content))
})

test('italic and bold against each other that can join as one run of * still go out as one', () => {
  assert.equal(md([mark('em', 'foo'), mark('strong', 'bar')]), '# T\n\n*foo***bar**\n')
  assert.equal(md([mark('strong', 'x'), mark('em', 'y'), mark('strong', 'z')]), '# T\n\n**x***y***z**\n')
  assert.deepEqual(back([mark('em', 'foo'), mark('strong', 'bar')]), [mark('em', 'foo'), mark('strong', 'bar')])
})
