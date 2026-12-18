import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexLinks} from './links.ts'
import {linkContext, linkMissing, type Inline, type Note} from './model.ts'
import {toNote} from './note-docs.ts'

test('draft IDs inside wikilinks resolve to the same note as published references', () => {
  const link: Inline = {type: 'wikilink', docId: 'drafts.pier', target: 'Pier', children: [{type: 'text', value: 'Pier'}]}
  const source = toNote({_id: 'source', body: {blocks: [{id: 'p', type: 'paragraph', content: [link, {...link, docId: 'pier'}]}]}})
  const pier = toNote({_id: 'drafts.pier', title: 'Renamed pier'})
  const links = indexLinks({notes: [source, pier], notebooks: []})
  assert.deepEqual(links.outs(source.id), ['pier'])
  assert.deepEqual(links.backs(pier.id), ['source'])
  assert.equal(links.total, 1)
  assert.equal(linkMissing(link, links.title), false)
  assert.equal(linkContext([source.blocks[0]], 'pier', links.title), 'Renamed pierRenamed pier')
  assert.equal(linkContext([{...source.blocks[0], content: [link]}], 'pier', links.title), 'Renamed pier')
})

// Tags are one tag whatever their case or accent form (sameTag in scope.ts), so the rail and the graph find a note
// that shares one, and a note that spells it twice counts it once.
test('a note shares a tag spelled in another case or accent form, counted once per tag', () => {
  const cafe = 'cafe\u0301'
  const note = (id: string, tags: string[]): Note => ({id, title: id, notebook: 'nb', tags, blocks: [], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})
  const l = indexLinks({
    notebooks: [],
    notes: [
      note('a', ['Work', 'Café']),
      note('b', ['work', cafe]),
      note('c', ['WORK', 'work', 'Work']),
      note('d', ['home']),
    ],
  })
  assert.deepEqual(l.sharesTag('a', 4), ['b', 'c'])
  assert.deepEqual(l.sharesTag('b', 4), ['a', 'c'])
  assert.deepEqual(l.sharesTag('c', 4), ['a', 'b'])
  assert.deepEqual(l.sharesTag('d', 4), [])
})
