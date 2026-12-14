import assert from 'node:assert/strict'
import {test} from 'node:test'
import {emptyPane} from './empty-pane.ts'
import {shelve} from './notebooks.ts'

const shelf = shelve([
  {id: 'nb-inbox', name: 'Inbox', parent: null},
  {id: 'nb-garden', name: 'Garden', parent: null},
])
const bare = shelve([])
const pane = (over: Partial<Parameters<typeof emptyPane>[0]>) => emptyPane({s: {}, shelf, shown: 0, trash: 0, canNew: true, settled: true, reach: 'online', ...over})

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
  assert.deepEqual(pane({shown: 3, keys: false}).line, 'Pick a note.', 'single-key shortcuts are off, so N does nothing')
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

const ARRIVING = 'Notes from Barkpark are still arriving.'
const OFFLINE = 'Notes from Barkpark will arrive when this device is online.'
const claims = /No notebooks yet|No notes yet|Nothing in|No notes tagged|Nothing to restore|No note to open|isn’t on this device/

test('before the first sync, an empty list makes no claim about the account: notes are still arriving', () => {
  const early = (over: Partial<Parameters<typeof emptyPane>[0]>) => pane({settled: false, ...over})
  for (const s of [{}, {nb: 'nb-garden'}, {tag: 'seeds'}, {q: 'tulips'}, {nb: 'nb-gone'}, {view: 'trash' as const}]) {
    for (const where of [{}, {shelf: bare, canNew: false}]) {
      const {line} = early({s, ...where})
      assert.equal(line, ARRIVING, JSON.stringify({s, where}))
      assert.doesNotMatch(line, claims)
    }
  }
  assert.equal(early({shelf: bare, canNew: false}).make, false, 'no New note with no notebook on this device')
  assert.equal(early({}).make, true, 'New note when a notebook is already here')
  assert.equal(early({s: {nb: 'nb-garden'}}).make, true)
  assert.equal(early({s: {q: 'tulips'}}).make, false)
  assert.equal(early({s: {nb: 'nb-gone'}}).make, false)
  assert.equal(early({s: {view: 'trash'}}).make, false)
})

test('before the first sync and offline, the pane says notes arrive once the device is online', () => {
  for (const s of [{}, {nb: 'nb-garden'}, {tag: 'seeds'}, {view: 'trash' as const}]) {
    for (const where of [{}, {shelf: bare, canNew: false}]) {
      const {line} = pane({settled: false, reach: 'offline', s, ...where})
      assert.equal(line, OFFLINE)
      assert.doesNotMatch(line, claims)
    }
  }
  assert.equal(pane({settled: false, reach: 'unreachable'}).line, 'Notes from Barkpark will arrive once Barkpark answers.')
})

test('once synced, an empty list is a fact again, online or not', () => {
  for (const reach of ['online', 'offline', 'unreachable'] as const) {
    assert.deepEqual(pane({reach}), {line: 'No notes yet.', make: true})
    assert.deepEqual(pane({reach, s: {nb: 'nb-garden'}}), {line: 'Nothing in Garden yet.', make: true})
    assert.deepEqual(pane({reach, s: {tag: 'seeds'}}), {line: 'No notes tagged #seeds yet.', make: true})
    assert.deepEqual(pane({reach, shelf: bare, canNew: false}), {line: 'No notebooks yet, so there is nowhere to put a new note.', make: false})
    assert.deepEqual(pane({reach, s: {view: 'trash'}}), {line: 'Nothing to restore.', make: false})
  }
})

test('before the first sync, notes already here can still be picked, and a missing note stays hedged', () => {
  assert.deepEqual(pane({settled: false, shown: 3}), {line: 'Pick a note, or press N for a new one.', make: false})
  assert.deepEqual(pane({settled: false, s: {view: 'trash'}, trash: 2}).line, 'Pick a note to restore it or delete it forever.')
  assert.match(pane({settled: false, s: {n: 'note-x'}}).line, /not arrived yet/)
})
