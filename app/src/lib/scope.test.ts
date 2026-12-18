import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sameTag, tagTally, visibleNotes, withOpenAt} from './scope.ts'
import {shelve} from './notebooks.ts'
import {when} from './when.ts'
import type {Note} from './model.ts'

const note = (id: string, tags: string[] = []) => ({id, tags, title: id, notebook: null, blocks: [], links: [], updatedAt: id}) as unknown as Note
const ids = (notes: Note[]) => notes.map((n) => n.id)
const shelf = {scope: () => []} as never

test('a tag matches in any case, and the list has one entry per tag, in its most used spelling', () => {
  const notes = [note('a', ['harbor']), note('b', ['Harbor']), note('c', ['harbor', 'Harbor']), note('d', ['tarn'])]
  assert.deepEqual(ids(visibleNotes(notes, {tag: 'HARBOR'}, shelf).notes).sort(), ['a', 'b', 'c'])
  assert.deepEqual(tagTally(notes), [['harbor', 3], ['tarn', 1]])
})

test('a tag spelled with composed or decomposed accents is one tag', () => {
  const notes = [note('a', ['caf\u00e9']), note('b', ['caf\u00e9']), note('c', ['Cafe\u0301']), note('d', ['cafe'])]
  assert.equal(sameTag('caf\u00e9', 'CAFE\u0301'), true)
  assert.deepEqual(ids(visibleNotes(notes, {tag: 'CAF\u00c9'}, shelf).notes).sort(), ['a', 'b', 'c'])
  assert.deepEqual(ids(visibleNotes(notes, {tag: 'cafe\u0301'}, shelf).notes).sort(), ['a', 'b', 'c'])
  assert.deepEqual(tagTally(notes), [['caf\u00e9', 3], ['cafe', 1]])
})

test('an open note outside the window keeps its row as the window grows', () => {
  const notes = 'abcdefgh'.split('').map((id) => note(id))
  assert.deepEqual(ids(withOpenAt(notes, 3, 'g', 3)), ['a', 'b', 'c', 'g'])
  assert.deepEqual(ids(withOpenAt(notes, 5, 'g', 3)), ['a', 'b', 'c', 'g', 'd', 'e'])
  assert.deepEqual(ids(withOpenAt(notes, 8, 'g', 3)), ['a', 'b', 'c', 'g', 'd', 'e', 'f', 'h'])
  assert.deepEqual(ids(withOpenAt(notes, 3, 'b', -1)), ['a', 'b', 'c'])
  assert.deepEqual(ids(withOpenAt(notes, 3, 'gone', 3)), ['a', 'b', 'c'])
})

test('a notebook cycle leaves each member accessible and keeps its ordinary children', () => {
  const stack = shelve([
    {id: 'a', name: 'A', parent: 'b'},
    {id: 'b', name: 'B', parent: 'c'},
    {id: 'c', name: 'C', parent: 'a'},
    {id: 'd', name: 'D', parent: 'a'},
  ])
  assert.deepEqual(stack.roots.map((nb) => nb.id), ['a', 'b', 'c'])
  assert.deepEqual(stack.children('a').map((nb) => nb.id), ['d'])
  assert.deepEqual(stack.path('a'), ['A'])
  assert.deepEqual(stack.path('d'), ['A', 'D'])
  const notes = ['a', 'b', 'c', 'd'].map((id) => ({...note(id), notebook: id}))
  assert.deepEqual(ids(visibleNotes(notes, {nb: 'a'}, stack).notes), ['d', 'a'])
})

test('yesterday is the previous local calendar date even across years 99 and 100', () => {
  const now = new Date(2000, 0, 1, 12)
  now.setFullYear(100)
  const previous = new Date(now)
  previous.setDate(0)
  assert.equal(when(previous.toISOString(), now), 'Yesterday')
  assert.equal(when(previous.toISOString(), new Date(NaN)), '')
})
