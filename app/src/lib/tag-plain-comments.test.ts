import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// YAML ends a plain value at a # that opens it or follows a space and has a space or the line end after it, so a
// comment written after a bare tag is no part of that tag: - rope # main is the tag rope, not rope # main.
test('a comment after a bare front-matter tag, or in place of one, is no part of the tags', () => {
  assert.deepEqual(tagsOf('tags:\n  - rope # main\n  - tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags:\n  - rope   #\n  - tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: rope, tide # from Obsidian'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: rope, # tide'), ['rope'])
  assert.deepEqual(tagsOf('tags:\n  - # none yet\n  - tide'), ['tide'])
  assert.deepEqual(tagsOf('tags:\n  - null # cleared\n  - tide'), ['tide'])
  assert.deepEqual(tagsOf('tags: null # none'), [])
})

test('a comment on the tags row itself leaves the list under it to be read', () => {
  assert.deepEqual(tagsOf('tags: # the list below\n  - rope\n  - tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: #\n  - rope'), ['rope'])
})

test('a # that marks a tag, or sits inside a word, is still read as before', () => {
  assert.deepEqual(tagsOf('tags: rope, #tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags:\n  - #rope\n  - C#'), ['rope', 'C#'])
  assert.deepEqual(tagsOf('tags: rope #tide'), ['rope #tide'])
  assert.deepEqual(tagsOf('tags: [a, "b c", #d]'), ['a', 'b c', 'd'])
  assert.deepEqual(tagsOf("tags: 'x # y'"), ['x # y'])
  assert.deepEqual(tagsOf('tags:\n  - "x # y"'), ['x # y'])
})
