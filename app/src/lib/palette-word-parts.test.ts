import {test} from 'node:test'
import assert from 'node:assert/strict'
import {shelve} from './notebooks.ts'
import {rank, type Ask} from './palette.ts'

const shelf = shelve([
  {id: 'nb-m', name: 'Mum’s Christmas recipes', parent: null},
  {id: 'nb-f', name: 'Follow-up calls 2026', parent: null},
])
const ask = (q: string, more: Partial<Ask> = {}): Ask => ({q, here: {}, notes: [], shelf, tags: [], recents: [], canNew: true, ...more})
const keys = (a: Ask) => rank(a).picks.map((p) => p.key)

test('a typed word holding an apostrophe or a hyphen finds a name by its words in any order', () => {
  assert.deepEqual(keys(ask("mum's recipes")), ['notebook:nb-m'])
  assert.deepEqual(keys(ask('recipes mum’s')), ['notebook:nb-m'])
  assert.deepEqual(keys(ask('calls follow-up')), ['notebook:nb-f'])
  assert.deepEqual(keys(ask('2026 follow')), ['notebook:nb-f'])
  assert.deepEqual(keys(ask('note today’s')), ['today'])
  assert.deepEqual(keys(ask('2024 follow-up')), [])
  assert.deepEqual(keys(ask("um's recipes")), [])
  assert.deepEqual(keys(ask('to-do weekly', {shelf: shelve([]), tags: [['weekly to-do', 1]]})), ['tag:weekly to-do'])
})
