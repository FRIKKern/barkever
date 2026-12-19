import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (): Read => {
  let n = 0
  return {fallback: '', id: () => `b${++n}`, resolve: () => undefined}
}
const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, read()).tags

// YAML lets a blank row or a comment row sit between the items of a block list, so a hand-edited tags list that
// leaves a gap or notes one item keeps every tag after it rather than stopping at the gap.
test('a blank row inside a front-matter tags list keeps the tags after it', () => {
  assert.deepEqual(tagsOf('tags:\n  - rope\n\n  - tide'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags:\n- rope\n   \n- tide\n- pier'), ['rope', 'tide', 'pier'])
})

test('a comment row inside or before a front-matter tags list keeps the tags after it', () => {
  assert.deepEqual(tagsOf('tags:\n  # work\n  - rope\n  # home\n  - tide'), ['rope', 'tide'])
})

test('the tags list still ends at the next key, even after a blank row', () => {
  assert.deepEqual(tagsOf('tags:\n  - rope\n\nnotebook: Boats\n  - not a tag'), ['rope'])
  assert.deepEqual(tagsOf('tags:\n  - rope\n\n# done\ntitle: Pier'), ['rope'])
})
