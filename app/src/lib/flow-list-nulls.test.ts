import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// A [ ] list is a YAML list too, so a bare ~ or null item in it has no value, as it has in a block list. A script that
// writes front matter with JSON.stringify writes a hole or an undefined tag as null: ["rope",null] is the one tag rope.
test('a null item in a [ ] front-matter tags list is no tag, and the tags around it stay', () => {
  assert.deepEqual(tagsOf('tags: ["rope",null,"tide"]'), ['rope', 'tide'])
  for (const nil of ['~', 'null', 'Null', 'NULL']) assert.deepEqual(tagsOf(`tags: [rope, ${nil}, tide]`), ['rope', 'tide'], nil)
  assert.deepEqual(tagsOf('tags: [null]'), [])
  assert.deepEqual(tagsOf('tags:\n  - [rope, null]\n  - tide'), ['rope', 'tide'])
})

test('null quoted in a [ ] list, or outside one, is still a tag', () => {
  assert.deepEqual(tagsOf('tags: ["null", rope]'), ['null', 'rope'])
  assert.deepEqual(tagsOf("tags: ['~', rope]"), ['~', 'rope'])
  assert.deepEqual(tagsOf('tags: ["null","rope"]'), ['null', 'rope'])
  assert.deepEqual(tagsOf('tags: [nullable, rope]'), ['nullable', 'rope'])
  assert.deepEqual(tagsOf('tags: null, rope'), ['null', 'rope'])
})
