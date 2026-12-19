import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Block, Inline, Note} from './model.ts'

// A mark's run of * set right against the run of the mark before it joins it, and Markdown pairs an opening run with a
// closing one only if their lengths do not add to a multiple of three. Bold a. then italic that opens with bold (b went
// out as **a.*****(b**c*, whose run of five cannot pair with the closing *, so the italic came back as words with stars.
const text = (value: string): Inline => ({type: 'text', value})
const mark = (type: string, ...children: Inline[]): Inline => ({type, children})
const read: Read = {fallback: 'F', id: () => 'b', resolve: () => undefined}
const note = (content: Inline[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content} as Block], links: [], updatedAt: '2026-12-01', rev: 'r', conflicts: [], gen: 0})
const md = (content: Inline[]) => toMarkdown(note(content), {title: () => undefined})
const back = (content: Inline[]) => fromMarkdown(md(content), read).blocks[0].content

test('a mark whose run of * joins the run before it into one that cannot pair comes back marked', () => {
  const cases: Inline[][] = [
    [mark('strong', text('a.')), mark('em', mark('strong', text('(b')), text('c'))],
    [mark('em', text('a.')), mark('strong', mark('em', text('(b')), text('c'))],
    [text('See '), mark('strong', text('Done.')), mark('em', mark('strong', text('(maybe)')), text(' later')), text(' today')],
  ]
  for (const content of cases) assert.deepEqual(back(content), content, md(content))
})

test('marks whose joined runs of * can pair still go out as runs', () => {
  assert.equal(md([mark('strong', text('a.')), mark('em', mark('strong', text('(b')))]), '# T\n\n**a.*****(b***\n')
  assert.equal(md([mark('em', text('foo')), mark('strong', text('bar'))]), '# T\n\n*foo***bar**\n')
  assert.equal(md([mark('strong', text('x')), mark('em', text('y')), mark('strong', text('z'))]), '# T\n\n**x***y***z**\n')
})
