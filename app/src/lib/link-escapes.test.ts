import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import {titleIn, type Inline, type Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const link = (href: string, words: string): Inline => ({type: 'link', href, children: [text(words)]}) as Inline
const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const content = (md: string) => fromMarkdown(md, read()).blocks[0].content

// Markdown lets a backslash escape punctuation in a link's address as anywhere else, and many tools write
// [docs](https://example.com/a\_b). The link goes to the address without the backslash, which a browser
// would otherwise read as a slash and open another page.
test('a backslash-escaped character in a link address is the character, not a backslash', () => {
  assert.deepEqual(content('See [the guide](https://example.com/my\\_guide) first.'), [text('See '), link('https://example.com/my_guide', 'the guide'), text(' first.')])
  assert.deepEqual(content('[a*b](https://example.com/a\\*b)'), [link('https://example.com/a*b', 'a*b')])
})

test('an escaped bracket closes nothing, so the whole address stays in the link', () => {
  assert.deepEqual(content('[wiki](https://example.com/Boat_\\(ship\\)) here'), [link('https://example.com/Boat_(ship)', 'wiki'), text(' here')])
  assert.deepEqual(content('[x](https://example.com/q\\)) after'), [link('https://example.com/q)', 'x'), text(' after')])
  assert.deepEqual(content('[x](<https://example.com/a\\>b>)'), [link('https://example.com/a>b', 'x')])
})

test('a backslash before anything but punctuation stays a backslash', () => {
  assert.deepEqual(content('[share](smb://host/a\\b)'), [link('smb://host/a\\b', 'share')])
})

test('an escaped colon cannot slip a script link past the check', () => {
  assert.deepEqual(content('[x](javascript\\:alert)'), [text('x')])
})

test('a link address holding backslashes comes back the same after export and import', () => {
  const note = (href: string): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content: [link(href, 'go')]}], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
  for (const href of ['https://example.com/a\\_b', 'smb://host/share\\', 'file:///C:\\notes\\*.md', 'https://example.com/\\\\x']) {
    const md = toMarkdown(note(href), {title: titleIn(new Map())})
    assert.deepEqual(fromMarkdown(md, read()).blocks[0].content, [link(href, 'go')], md)
  }
})

// An address may hold a ( or ) with no partner, which import would read as the end of the link or leave the link
// open, so each bracket goes out escaped and the whole address, with nothing after it, comes back.
test('a link address holding an unmatched bracket comes back the same after export and import', () => {
  const note = (href: string): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', content: [link(href, 'go'), text(' after')]}], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
  for (const href of ['https://example.com/q)', 'https://example.com/a)b', 'https://example.com/(a', 'https://example.com/)(', 'https://en.wikipedia.org/wiki/Boat_(ship)', 'https://example.com/a\\)b']) {
    const md = toMarkdown(note(href), {title: titleIn(new Map())})
    assert.deepEqual(fromMarkdown(md, read()).blocks[0].content, [link(href, 'go'), text(' after')], md)
  }
})

test('an image address holding an unmatched bracket still goes out as an image', () => {
  const note: Note = {id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'i', type: 'image', src: 'https://example.com/a)b.png'}], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0}
  const md = toMarkdown(note, {title: titleIn(new Map())})
  assert.deepEqual(fromMarkdown(md, read()).blocks.map((b) => [b.type, (b as {src?: string}).src]), [['image', 'https://example.com/a%29b.png']], md)
})
