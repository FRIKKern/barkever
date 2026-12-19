import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown} from './markdown-in.ts'
import {toMarkdown} from './markdown-out.ts'
import type {Note} from './model.ts'

const note = (tags: string[]): Note => ({id: 'n', title: 'Pier', notebook: 'nb', tags, blocks: [], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})

const back = (tags: string[]) => {
  let k = 0
  const md = toMarkdown(note(tags), {title: () => undefined})
  return {md, tags: fromMarkdown(md, {fallback: '', id: () => `b${++k}`, resolve: () => undefined}).tags}
}

// Export writes the tags as one JSON list, which already hands back each tag as stored. Quotes a tag holds at its ends
// are part of the tag, so they come back, as they would from any YAML reader of that list.
test('a tag held in quotes keeps its quotes through export and import', () => {
  for (const tags of [['"draft"'], ["'v2'"], ['rope', '"quoted"', 'tide'], ['"a, b"'], ['"']]) {
    const {md, tags: got} = back(tags)
    assert.deepEqual(got, tags, md)
  }
})

test('a hand-written [ ] list that is JSON reads each quoted tag once', () => {
  const tagsOf = (front: string) => fromMarkdown(`---\n${front}\n---\n# Pier\nWords`, {fallback: '', id: () => 'b', resolve: () => undefined}).tags
  assert.deepEqual(tagsOf('tags: ["\\"draft\\"", "\'v2\'"]'), ['"draft"', "'v2'"])
  assert.deepEqual(tagsOf('tags: ["rope", "tide"]'), ['rope', 'tide'])
  assert.deepEqual(tagsOf('tags: [" rope ", "#tide"]'), ['rope', 'tide'])
  assert.deepEqual(tagsOf("tags: ['rope', \"tide\"]"), ['rope', 'tide'])
})
