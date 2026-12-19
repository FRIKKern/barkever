import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Inline, Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const link = (href: string): Inline => ({type: 'link', href, children: [text(href)]}) as Inline
const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const content = (md: string) => fromMarkdown(md, read()).blocks[0].content

// A web address in square or curly brackets links the address, not the bracket that closes the words round it.
test('a bare web address in square or curly brackets becomes a link without the closing bracket', () => {
  assert.deepEqual(content('notes [https://example.com] here'), [text('notes ['), link('https://example.com'), text('] here')])
  assert.deepEqual(content('[see https://example.com/guide]'), [text('[see '), link('https://example.com/guide'), text(']')])
  assert.deepEqual(content('{https://example.com/a}.'), [text('{'), link('https://example.com/a'), text('}.')])
})

test('a bracket closed inside a bare web address stays in the link', () => {
  assert.deepEqual(content('go to https://example.com/list[1] now'), [text('go to '), link('https://example.com/list[1]'), text(' now')])
  assert.deepEqual(content('go to https://example.com/{id} now'), [text('go to '), link('https://example.com/{id}'), text(' now')])
})

// Export escapes the brackets in text, and the text reads back with them, so the address comes back without the bracket too.
test('a note whose text holds a bracketed web address exports and imports with the link intact', () => {
  const note: Note = {id: 'n', title: 'Refs', notebook: null, tags: [], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0, blocks: [{id: 'p', type: 'paragraph', content: [text('Source [https://example.com/paper]')]}]}
  const back = fromMarkdown(toMarkdown(note, {title: () => undefined}), read())
  assert.deepEqual(back.blocks[0].content, [text('Source ['), link('https://example.com/paper'), text(']')])
})
