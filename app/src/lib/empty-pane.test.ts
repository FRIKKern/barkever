import assert from 'node:assert/strict'
import {test} from 'node:test'
import {emptyPane} from './empty-pane.ts'
import {shelve} from './notebooks.ts'

const shelf = shelve([
  {id: 'nb-inbox', name: 'Inbox', parent: null},
  {id: 'nb-garden', name: 'Garden', parent: null},
])
const bare = shelve([])
const pane = (over: Partial<Parameters<typeof emptyPane>[0]>) => emptyPane({s: {}, shelf, shown: 0, trash: 0, canNew: true, ...over})

test('a new account is told it has no notes yet and offered New note, not asked to pick one', () => {
  assert.deepEqual(pane({}), {line: 'No notes yet.', make: true})
})

test('an empty notebook or tag names what is empty and offers a note there', () => {
  assert.deepEqual(pane({s: {nb: 'nb-garden'}}), {line: 'Nothing in Garden yet.', make: true})
  assert.deepEqual(pane({s: {tag: 'seeds'}}), {line: 'No notes tagged #seeds yet.', make: true})
})

test('with nowhere to put a note, the pane says why instead of offering one', () => {
  assert.deepEqual(pane({shelf: bare, canNew: false}), {line: 'No notebooks yet, so there is nowhere to put a new note.', make: false})
  assert.deepEqual(pane({shelf: bare, canNew: false, s: {tag: 'seeds'}}), {line: 'No notebooks yet, so there is nowhere to put a new note.', make: false})
})

test('a notebook link that is not on this device does not offer a note that would land somewhere else', () => {
  assert.deepEqual(pane({s: {nb: 'nb-gone'}}), {line: 'That notebook isn’t on this device.', make: false})
})

test('a search with no hits points at the search, and offers no blank note', () => {
  assert.deepEqual(pane({s: {q: 'tulips'}}), {line: 'No note to open. Try other words, or clear the search.', make: false})
  assert.deepEqual(pane({s: {q: '  '}}).line, 'No notes yet.')
})

test('"Pick a note" only when there is one to pick, and N only when N works', () => {
  assert.deepEqual(pane({shown: 3}), {line: 'Pick a note, or press N for a new one.', make: false})
  assert.deepEqual(pane({shown: 3, s: {nb: 'nb-garden'}}).line, 'Pick a note, or press N for a new one.')
  assert.deepEqual(pane({shown: 3, canNew: false, shelf: bare}).line, 'Pick a note.')
  for (const s of [{}, {nb: 'nb-garden'}, {tag: 'seeds'}, {q: 'tulips'}, {nb: 'nb-gone'}]) assert.doesNotMatch(pane({s}).line, /Pick a note/)
})

test('a note that is not here is not called gone for certain: it may still be on its way', () => {
  const {line, make} = pane({s: {n: 'note-x'}, shown: 4})
  assert.equal(line, 'That note isn’t on this device. It may have been deleted for good, or not arrived yet.')
  assert.equal(make, false)
  assert.doesNotMatch(line, /^That note is gone/)
})

test('Trash says when there is nothing to restore', () => {
  assert.deepEqual(pane({s: {view: 'trash'}, trash: 2}), {line: 'Pick a note to restore it or delete it forever.', make: false})
  assert.deepEqual(pane({s: {view: 'trash'}, trash: 0}), {line: 'Nothing to restore.', make: false})
})
