import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// YAML ends a value at a # after a space, so a comment after a closed [ ] list or a quoted string is not a tag, and the
// last tag does not take the bracket, the quote and the comment with it: tags: [rope, tide] # from Obsidian is rope and tide.
test('a comment after a closed [ ] list or quoted front-matter tags value is no part of the tags', () => {
  assert.deepEqual(tagsOf('tags: [rope, tide] # from Obsidian'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: ["rope","tide"]  # exported'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: [rope] #todo'), ['rope'])
  assert.deepEqual(tagsOf("tags: 'rope, tide' # two"), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: "rope" # one'), ['rope'])
  assert.deepEqual(tagsOf('tags:\n  - "rope" # main\n  - [tide, pier] # both'), ['rope', 'tide', 'pier'])
})

test('a # inside a whole list or quoted string, or marking a bare tag, is still read as before', () => {
  assert.deepEqual(tagsOf('tags: ["a] #b"]'), ['a] #b'])
  assert.deepEqual(tagsOf("tags: 'x # y'"), ['x # y'])
  assert.deepEqual(tagsOf('tags: "x # y"'), ['x # y'])
  assert.deepEqual(tagsOf('tags: rope, #tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: [#rope, #tide]'), ['rope', 'tide'])
})
