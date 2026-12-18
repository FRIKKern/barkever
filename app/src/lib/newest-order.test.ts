import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newest} from './search.ts'
import type {Note} from './model.ts'

const note = (id: string, updatedAt: string) => ({id, title: id, notebook: null, tags: [], blocks: [], links: [], updatedAt, rev: '', conflicts: [], gen: 0}) as Note
const order = (...notes: Note[]) => [...notes].sort(newest).map((n) => n.id)

// Barkpark may stamp a note to the second (…T09:00:00Z) while an edit on this device stamps it with toISOString,
// to the millisecond (…T09:00:00.500Z). Read as text, the . sorts before the Z, so the later edit read as the older note.
test('a note edited half a second after another comes first, however finely each time is written', () => {
  const server = note('server', '2026-12-10T09:00:00Z')
  const local = note('local', '2026-12-10T09:00:00.500Z')
  assert.deepEqual(order(server, local), ['local', 'server'])
  assert.deepEqual(order(local, server), ['local', 'server'])
})

test('times written alike, unreadable times and equal times keep their order', () => {
  assert.deepEqual(order(note('a', '2026-12-10T09:00:00.100Z'), note('b', '2026-12-10T09:00:01.000Z')), ['b', 'a'])
  assert.deepEqual(order(note('a', ''), note('b', '2026-12-10T09:00:00Z')), ['b', 'a'])
  assert.deepEqual(order(note('a', 'x'), note('b', 'y')), ['b', 'a'])
  assert.deepEqual(order(note('b', '2026-12-10T09:00:00Z'), note('a', '2026-12-10T09:00:00Z')), ['a', 'b'])
})
