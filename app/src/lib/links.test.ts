import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexLinks} from './links.ts'
import {linkContext, linkMissing, type Inline} from './model.ts'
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
