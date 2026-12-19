import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// In a YAML block list a bare - is an item with no value, as is - ~ or - null: a hand-edited tags list often keeps a
// stub row for a tag still to be named. Such an item is no tag, and the list goes on past it, so no tag after it is lost.
test('a bare - item in a front-matter tags list keeps the tags after it', () => {
  assert.deepEqual(tagsOf('tags:\n  - rope\n  -\n  - tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags:\n-\n- rope\n-\t\n- tide'), ['rope', 'tide'])
})

test('a null item in a front-matter tags list is no tag, and the tags after it stay', () => {
  for (const nil of ['~', 'null', 'Null', 'NULL']) assert.deepEqual(tagsOf(`tags:\n  - rope\n  - ${nil}\n  - tide`), ['rope', 'tide'], nil)
})

test('a quoted null item, a word holding null, and a row that is not an item still read as before', () => {
  assert.deepEqual(tagsOf('tags:\n  - "null"\n  - \'~\'\n  - nullable'), ['null', '~', 'nullable'])
  assert.deepEqual(tagsOf('tags:\n  - rope\n  -tide\n  - pier'), ['rope'])
  assert.deepEqual(tagsOf('tags:\n  - rope\n  -\nnotebook: Boats\n  - not a tag'), ['rope'])
})
