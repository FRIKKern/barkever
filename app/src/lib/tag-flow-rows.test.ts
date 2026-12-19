import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// YAML reads a [ ] list that runs on over the indented rows under it as one list. Prettier wraps a long one that way,
// opening it on the row under tags:, and a hand edit may break one after a comma, so every tag in it comes in.
test('a front-matter [ ] tags list wrapped over several rows keeps every tag in it', () => {
  assert.deepEqual(tagsOf('tags: [rope,\n  tide, pier]'), ['rope', 'tide', 'pier'])
  assert.deepEqual(tagsOf('tags:\n  [rope, tide]'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags:\n  [\n    rope,\n    "tide",\n    pier,\n  ]'), ['rope', 'tide', 'pier'])
  assert.deepEqual(tagsOf('tags: [rope,\n  tide] # from Obsidian\nnotebook: Boats'), ['rope', 'tide'])
})

test('a one-row tags value, a block list and the next key still read as before', () => {
  assert.deepEqual(tagsOf('tags: [rope, tide]\n  - not a tag'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: [rope,\nnotebook: Boats'), ['rope'])
  assert.deepEqual(tagsOf('tags:\n  - rope\n  - [tide, pier]'), ['rope', 'tide', 'pier'])
  assert.deepEqual(tagsOf('tags: rope, tide\nnotebook: Boats'), ['rope', 'tide'])
})
