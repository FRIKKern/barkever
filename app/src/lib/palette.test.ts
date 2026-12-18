import {test} from 'node:test'
import assert from 'node:assert/strict'
import {shelve} from './notebooks.ts'
import {rank, type Ask} from './palette.ts'
import type {Note} from './model.ts'

const note = (id: string, title: string, body: string, updatedAt: string, tags: string[] = []) =>
  ({id, title, tags, notebook: 'nb-w', blocks: [{id: `${id}-p`, type: 'paragraph', content: [{type: 'text', value: body}]}], links: [], updatedAt, rev: '', conflicts: [], gen: 0}) as Note

const notes = [
  note('plan', 'Garden plan', 'beds and paths', '2026-10-01'),
  note('sync', 'Weekly sync', 'talked about the garden shed', '2026-10-05', ['garden']),
  note('garden', 'Garden', 'seeds to buy', '2026-10-02', ['garden']),
  note('board', 'Board meeting', 'quarterly numbers', '2026-10-03', ['work']),
]
const shelf = shelve([
  {id: 'nb-g', name: 'Gardening', parent: null},
  {id: 'nb-w', name: 'Work', parent: null},
  {id: 'nb-wk', name: 'Weekly', parent: 'nb-w'},
])
const ask = (q: string, more: Partial<Ask> = {}): Ask => ({q, here: {}, notes, shelf, tags: [['garden', 2], ['work', 1]], recents: [], canNew: true, ...more})
const keys = (a: Ask) => rank(a).picks.map((p) => p.key)
const pick = (a: Ask, key: string) => rank(a).picks.find((p) => p.key === key)

test('one query ranks tags, notebooks and notes together: exact, then prefix, then body words, then a search of all notes when a note matches', () => {
  assert.deepEqual(keys(ask('garden')), ['tag:garden', 'note:garden', 'notebook:nb-g', 'note:plan', 'note:sync', 'search'])
  assert.deepEqual(keys(ask('#gard')), ['notebook:nb-g', 'tag:garden', 'note:garden', 'note:plan', 'note:sync', 'search'])
  assert.deepEqual(keys(ask('shed')), ['note:sync', 'search'])
  assert.deepEqual(keys(ask('xyzzy')), [])
  assert.deepEqual(keys(ask('gardening')), ['notebook:nb-g'], 'no search of all notes when it would open an empty list')
  assert.equal(pick(ask('garden'), 'search')?.detail, '3 notes')
  assert.equal(pick(ask('shed'), 'search')?.detail, '1 note')
})

test('commands match by their words, and only show when they can run', () => {
  assert.equal(keys(ask('new'))[0], 'new')
  assert.ok(!keys(ask('new', {canNew: false})).includes('new'))
  assert.equal(keys(ask('today'))[0], 'today')
  assert.equal(keys(ask('daily'))[0], 'today')
  assert.ok(!keys(ask('today', {canNew: false})).includes('today'))
  assert.deepEqual(keys(ask('board')), ['note:board', 'tasks', 'search'])
  assert.equal(keys(ask('todo'))[0], 'tasks')
  assert.equal(keys(ask('all notes', {here: {nb: 'nb-w'}}))[0], 'all')
  assert.ok(!keys(ask('rail')).includes('rail'))
  assert.equal(keys(ask('rail', {here: {n: 'plan'}}))[0], 'rail')
  assert.ok(!keys(ask('sign out')).some((k) => /sign|out/.test(k)))
})

test('an empty query shows recent notes first, then the commands', () => {
  assert.deepEqual(keys(ask('', {recents: ['sync', 'gone', 'plan']})), ['note:sync', 'note:plan', 'new', 'today', 'tasks', 'map'])
  assert.deepEqual(keys(ask('  ', {here: {n: 'plan'}})), ['new', 'today', 'tasks', 'map', 'all', 'rail'])
})

test('repeated recent IDs occupy one slot each', () => {
  assert.deepEqual(keys(ask('', {recents: ['sync', 'sync', 'gone', 'plan', 'sync', 'garden']})).slice(0, 4), ['note:sync', 'note:plan', 'note:garden', 'new'])
})

test('spacing in a title or notebook name does not demote an exact match', () => {
  const padded = note('exact', 'Garden   plan', '', '2026-10-01')
  const prefix = note('prefix', 'Garden plans', '', '2026-10-06')
  const garden = shelve([{id: 'nb-plan', name: 'Garden\tplan', parent: null}])
  assert.deepEqual(keys(ask(' Garden plan ', {notes: [prefix, padded], shelf: garden})), ['notebook:nb-plan', 'note:exact', 'note:prefix', 'search'])
})

test('the palette hides the command for the view you are on', () => {
  assert.ok(!keys(ask('', {here: {view: 'map'}})).includes('map'))
  assert.ok(!keys(ask('graph', {here: {view: 'map'}})).includes('map'))
  assert.ok(!keys(ask('', {here: {view: 'tasks'}})).includes('tasks'))
  assert.ok(!keys(ask('all notes')).includes('all'))
  assert.ok(keys(ask('', {here: {n: 'plan'}})).includes('all'))
})

test('each pick names the search it opens: notes keep the scope, places replace it, actions have none', () => {
  const here = {nb: 'nb-w', n: 'board'}
  assert.deepEqual(pick(ask('garden plan', {here}), 'note:plan')?.to, {nb: 'nb-w', n: 'plan'})
  assert.deepEqual(pick(ask('garden', {here: {tag: 'work', q: 'x', view: 'tasks'}}), 'note:garden')?.to, {tag: 'work', n: 'garden'})
  assert.deepEqual(pick(ask('garden', {here}), 'notebook:nb-g')?.to, {nb: 'nb-g'})
  assert.deepEqual(pick(ask('weekly', {here}), 'notebook:nb-wk')?.detail, 'Work')
  assert.deepEqual(pick(ask('garden', {here}), 'tag:garden')?.to, {tag: 'garden'})
  assert.deepEqual(pick(ask(' garden shed ', {here}), 'search')?.to, {q: 'garden shed'})
  assert.deepEqual(pick(ask('tasks', {here}), 'tasks')?.to, {view: 'tasks'})
  assert.deepEqual(pick(ask('graph', {here}), 'map')?.to, {...here, view: 'map'})
  assert.deepEqual(pick(ask('map', {here: {n: 'plan', view: 'tasks'}}), 'map')?.to, {n: 'plan', view: 'map'})
  assert.deepEqual(pick(ask('all', {here}), 'all')?.to, {})
  assert.deepEqual(pick(ask('new', {here}), 'new'), {key: 'new', kind: 'command', label: 'New note', score: 10, act: 'new'})
  assert.deepEqual(pick(ask('rail', {here}), 'rail')?.act, 'rail')
})

test('the words to mark come from the note search, typos included', () => {
  assert.deepEqual(rank(ask('gardn')).marks, ['gardn', 'garden'])
})

test('a word with combining marks stays one word, so a later word in a name still matches by its start', () => {
  const hindi = shelve([{id: 'nb-hi', name: 'Notes हिन्दी', parent: null}])
  assert.deepEqual(keys(ask('हिन्दी', {notes: [], shelf: hindi, tags: [['रोज़ हिन्दी', 1]]})), ['notebook:nb-hi', 'tag:रोज़ हिन्दी'])
  assert.deepEqual(keys(ask('हिन्', {notes: [], shelf: hindi, tags: []})), ['notebook:nb-hi'])
})

test('a name or title stored with decomposed accents matches the same query typed composed', () => {
  const decomposed = 'Café'
  const cafe = shelve([{id: 'nb-cafe', name: decomposed, parent: null}])
  const title = note('cafe', decomposed, '', '2026-10-01')
  const prefix = note('menu', 'Café menu', '', '2026-10-06')
  assert.deepEqual(keys(ask('Café', {notes: [prefix, title], shelf: cafe, tags: [[`old ${decomposed.toLowerCase()}`, 1]]})), ['notebook:nb-cafe', 'note:cafe', 'note:menu', 'tag:old café', 'search'])
  assert.equal(pick(ask('café', {notes: [title], shelf: cafe, tags: []}), 'note:cafe')?.score, 12)
})

test('a straight apostrophe finds a label typeset with a curly one, and the other way round', () => {
  assert.equal(keys(ask("today's"))[0], 'today')
  assert.equal(keys(ask("Today's note"))[0], 'today')
  assert.equal(pick(ask("today's note"), 'today')?.score, pick(ask('today’s note'), 'today')?.score)
  const mums = shelve([{id: 'nb-m', name: 'Mum’s recipes', parent: null}])
  assert.equal(keys(ask("mum's", {shelf: mums}))[0], 'notebook:nb-m')
  const birthday = note('mum', 'Mum\u2019s birthday', 'cake', '2026-10-01')
  const gran = note('gran', "Gran's garden", 'roses', '2026-10-02')
  assert.deepEqual(keys(ask("mum's birthday", {notes: [birthday, gran], shelf: shelve([]), tags: []})), ['note:mum', 'search'])
  assert.equal(pick(ask("mum's birthday", {notes: [birthday], shelf: shelve([]), tags: []}), 'note:mum')?.score, 12)
  assert.deepEqual(keys(ask('gran\u2019s', {notes: [birthday, gran], shelf: shelve([]), tags: []})), ['note:gran', 'search'])
})

test('a title that starts with # ranks first when typed in full, ahead of a title that starts with the words after it', () => {
  const hashed = note('hashed', '#1 priority', '', '2026-10-01')
  const longer = note('longer', '1 priority list', '', '2026-10-06')
  const hashtag = shelve([{id: 'nb-h', name: '#inbox', parent: null}, {id: 'nb-i', name: 'Inbox zero', parent: null}])
  assert.deepEqual(keys(ask('#1 priority', {notes: [longer, hashed], shelf: shelve([]), tags: []})), ['note:hashed', 'note:longer', 'search'])
  assert.equal(pick(ask('#1 priority', {notes: [hashed], shelf: shelve([]), tags: []}), 'note:hashed')?.score, 12)
  assert.deepEqual(keys(ask('#inbox', {notes: [], shelf: hashtag, tags: []})), ['notebook:nb-h', 'notebook:nb-i'])
  assert.deepEqual(keys(ask('#garden', {notes: []})), ['tag:garden', 'notebook:nb-g'])
})
