import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Block, Inline, Note} from './model.ts'

// A run of * or ~ opens only where the words it starts do not begin with punctuation, or it follows a space or
// punctuation, and closes the same way. Chinese and Japanese set no space round a mark, so bold that starts with 「
// inside a sentence, like italic (bar) right after foo or bold Note: right before x, must still come back marked.
const text = (value: string): Inline => ({type: 'text', value})
const mark = (type: string, value: string): Inline => ({type, children: [text(value)]})
const read: Read = {fallback: 'F', id: () => 'b', resolve: () => undefined}
const note = (content: Inline[]): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content} as Block], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const md = (content: Inline[]) => toMarkdown(note(content), {title: () => undefined})
const back = (content: Inline[]) => fromMarkdown(md(content), read).blocks[0].content

test('a mark whose words start or end with punctuation, set right against other words, comes back marked', () => {
  const cases: Inline[][] = [
    [text('中文'), mark('strong', '「重要」'), text('文字')],
    [text('foo'), mark('em', '(bar)')],
    [mark('strong', 'Note:'), text('x')],
    [text('a'), mark('strikethrough', '"b"'), text('c')],
    [text('x'), mark('strong', '*')],
    [text('日本語の'), mark('em', '『本』'), text('です')],
  ]
  for (const content of cases) assert.deepEqual(back(content), content, md(content))
})

test('a mark that can open and close as a run of * or ~ still goes out as one', () => {
  assert.equal(md([text('Buy '), mark('strong', 'rope'), text(', '), mark('em', '(spare)'), text(' and '), mark('strikethrough', 'net'), text('.')]), '# T\n\nBuy **rope**, *(spare)* and ~~net~~.\n')
  assert.equal(md([text('中文'), mark('strong', '重要'), text('文字')]), '# T\n\n中文**重要**文字\n')
})

test('import reads bold, italic and strikethrough tags as it reads underline, and leaves an unclosed one as words', () => {
  const [p] = fromMarkdown('<strong>a</strong> <em>b</em> <del>c</del> <u>d</u> <em>open', read).blocks
  assert.deepEqual(p.content, [mark('strong', 'a'), text(' '), mark('em', 'b'), text(' '), mark('strikethrough', 'c'), text(' '), mark('underline', 'd'), text(' <em>open')])
})
