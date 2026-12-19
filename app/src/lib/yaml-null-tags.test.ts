import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tags = (front: string) => fromMarkdown(`---\n${front}\n---\nWords`, read()).tags

// YAML reads ~ and null (as null, Null or NULL) as no value, as a script that writes front matter does for a note with
// no tags (tags: null from PyYAML), so the note comes in with no tags, not a tag named null or ~.
test('a tags value that is YAML null brings in no tags', () => {
  for (const value of ['null', 'Null', 'NULL', '~', ' ~ ']) assert.deepEqual(tags(`tags: ${value}`), [], value)
})

test('null quoted, or as a word inside a longer value, is still a tag', () => {
  assert.deepEqual(tags('tags: "null"'), ['null'])
  assert.deepEqual(tags("tags: '~'"), ['~'])
  assert.deepEqual(tags('tags: ["null"]'), ['null'])
  assert.deepEqual(tags('tags: null, rope'), ['null', 'rope'])
  assert.deepEqual(tags('tags: nullable'), ['nullable'])
  assert.deepEqual(tags('tags:\n  - rope\n  - tide'), ['rope', 'tide'])
})
