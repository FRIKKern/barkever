import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mergeLocal, mergeNote, same, sameContent} from './merge.ts'
import {move, stepTags, tagsTo, tickAt, withTag} from './organize.ts'
import {lineKey} from '../lib/board.ts'
import {NOTE_FIELDS, type NoteDoc} from './note.ts'

const AT = '2026-10-29T12:00:00.000Z'
const server: NoteDoc = {_id: 'n1', _type: 'note', _rev: 'r0', title: 'Plan', notebook: {_ref: 'nb-work'}, tags: ['harbor'], links: [], body: {blocks: []}}
const changed = (n: NoteDoc) => NOTE_FIELDS.filter((f) => !same(n[f], server[f]))
const local = (n: NoteDoc, [shown, after]: [Partial<NoteDoc>, Partial<NoteDoc>]) => mergeLocal(n, shown, after, AT, 'k', 'me', server)

test('a move changes only the notebook', () => {
  const moved = local(server, move(server, 'nb-work', 'nb-home'))
  assert.equal(moved.notebook?._ref, 'nb-home')
  assert.deepEqual(moved.tags, ['harbor'])
  assert.equal(moved.conflicts, undefined)
  assert.deepEqual(changed(moved), ['notebook'])
})

test('adding and removing tags changes the list and nothing else', () => {
  const tagged = local(server, tagsTo(['harbor'], ['harbor', 'p3']))
  assert.deepEqual(tagged.tags, ['harbor', 'p3'])
  const untagged = local(tagged, tagsTo(['harbor', 'p3'], ['p3']))
  assert.deepEqual(untagged.tags, ['p3'])
  assert.deepEqual(changed(untagged), ['tags'])
})

test('a move here and a retag on another device both survive the merge', () => {
  const mine = local(server, move(server, 'nb-work', 'nb-home'))
  const theirs: NoteDoc = {...server, _rev: 'r1', tags: ['harbor', 'urgent']}
  const merged = mergeNote(server, mine, theirs, AT, 'me')
  assert.equal(merged.notebook?._ref, 'nb-home')
  assert.deepEqual(merged.tags, ['harbor', 'urgent'])
  assert.deepEqual(merged.conflicts ?? [], [])
})

test('a note with no notebook can be moved into one', () => {
  const loose: NoteDoc = {...server, notebook: undefined}
  assert.equal(local(loose, move(loose, null, 'nb-inbox')).notebook?._ref, 'nb-inbox')
})

test('a typed tag matches an existing one in any case, keeps its stored spelling and never doubles', () => {
  assert.deepEqual(withTag(['design'], ['Harbor', 'design'], 'harbor'), ['design', 'Harbor'])
  assert.deepEqual(withTag(['Harbor'], ['Harbor'], 'HARBOR'), ['Harbor'])
  assert.deepEqual(withTag([], [], '  #Field Notes '), ['field-notes'])
  const tags = ['a']
  assert.equal(withTag(tags, [], '  '), tags)
  assert.equal(withTag(tags, [], '## \t '), tags)
  assert.deepEqual(withTag([], ['Field-Notes'], '# Field Notes'), ['Field-Notes'])
})

test('one tag press names the tag it acted on: the stored spelling for an add, and leaves the tags alone when there is nothing to do', () => {
  const tags = ['design', 'Harbor']
  assert.deepEqual(stepTags(tags, ['Harbor', 'design'], {add: '#p3'}), {tags: ['design', 'Harbor', 'p3'], tag: 'p3'})
  assert.deepEqual(stepTags(tags, ['Harbor', 'design'], {add: 'harbor'}), {tags, tag: 'Harbor'})
  assert.deepEqual(stepTags(['design'], ['Field-Notes'], {add: 'field notes'}), {tags: ['design', 'Field-Notes'], tag: 'Field-Notes'})
  assert.deepEqual(stepTags(tags, [], {remove: 'design'}), {tags: ['Harbor'], tag: 'design'})
  assert.equal(stepTags(tags, [], {remove: 'p3'}).tags, tags)
})

test('choosing the shown notebook again preserves its reference and does not undo a concurrent move', () => {
  const before = {...server, notebook: {_type: 'reference', _ref: 'nb-work', _key: 'original'}}
  const after = {...server, notebook: {_type: 'reference', _ref: 'nb-home', _key: 'other'}}
  assert.deepEqual(move(before, 'nb-work', 'nb-work'), [{notebook: before.notebook}, {notebook: before.notebook}])
  assert.ok(sameContent(local(after, move(after, 'nb-work', 'nb-work')), after))
})

test('a tick changes only that line of the body, and a note with no body stays as it is', () => {
  const list = {id: 'c', type: 'list', task: true, items: [{text: 'Pump', checked: false}, {text: 'Oil'}]}
  const n: NoteDoc = {...server, body: {blocks: [{id: 'p', type: 'paragraph', content: []}, list]}}
  const after = tickAt(n, lineKey('c', 1, {text: 'Oil'}, 0))
  assert.deepEqual(after.body, {blocks: [n.body!.blocks[0], {...list, items: [{text: 'Pump', checked: false}, {text: 'Oil', checked: true}]}]})
  assert.deepEqual(NOTE_FIELDS.filter((f) => !same(after[f], n[f])), ['body'])
  const none: NoteDoc = {...server, body: undefined}
  assert.deepEqual(tickAt(none, lineKey('c', 0, {text: 'Pump'}, 0)), none)
})
