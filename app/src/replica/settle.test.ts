import '../chaos/hooks.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newDevice, use} from '../chaos/fake-db.ts'
import {mergeLocal, reconcile} from './merge.ts'
import {blockText, type Block} from '../lib/model.ts'
import type {NoteDoc as Note} from './note.ts'
import type {Entry} from './db.ts'
import {onChange, type Change} from './bus.ts'

const {ack, fail, settle} = await import('./settle.ts')
const {dismissVersion, keepVersion} = await import('./local.ts')

const AT = '2026-10-29T12:00:00.000Z'
const ME = 'dev-me'
const p = (id: string, text: string): Block => ({id, type: 'paragraph', content: [{type: 'text', value: text}]})
const note = (rev: string, title: string, by?: string, blocks: Block[] = []): Note => ({_id: 'n1', _type: 'note', _rev: rev, title, tags: [], links: [], body: {blocks}, by})

test('the typed-from list lasts until the next ack, so another writer reverting to an older title I typed from keeps a copy', async () => {
  const d = newDevice(ME)
  use(d)
  const typed = mergeLocal(note('r1', 'Meeting'), {title: 'Meeting'}, {title: 'Meeting notes'}, AT, 'local-1', ME, null)
  assert.equal(typed._typed?.length, 1)
  d.stores.notes.set('n1', typed)
  const entry = {id: 'n1', base: note('r1', 'Meeting'), v: 1, at: 0, sent: [typed]}
  d.stores.outbox.set('n1', entry)
  await ack(entry, note('r2', 'Meeting notes', ME))
  const acked = d.stores.notes.get('n1') as Note
  assert.equal(acked._typed, undefined)
  const again = mergeLocal(acked, {title: 'Meeting notes'}, {title: 'Meeting notes v2'}, AT, 'local-2', ME, null)
  const out = reconcile(acked, again, note('r3', 'Meeting', 'B'), AT, ME)!
  assert.deepEqual([out.title, out.conflicts?.map((c) => c.title)], ['Meeting notes v2', ['Meeting']])
})

test('a clean catch-up drops the typed-from list too', async () => {
  const d = newDevice(ME)
  use(d)
  d.stores.notes.set('n1', {...note('r1', 'Plan'), _typed: ['3.abc.def']})
  await settle('note', 'n1', note('r2', 'Plan B', 'B'), () => 'apply')
  assert.deepEqual([(d.stores.notes.get('n1') as Note).title, (d.stores.notes.get('n1') as Note)._typed], ['Plan B', undefined])
})

test('catch-up weighs every push since the last ack: a block made in an earlier one and deleted since stays deleted', async () => {
  const d = newDevice(ME)
  use(d)
  const [made, gone] = [note('r1', 'T', ME, [p('a', 'one'), p('n', 'new')]), note('r1', 'T', ME, [p('a', 'one')])]
  d.stores.notes.set('n1', gone)
  d.stores.outbox.set('n1', {id: 'n1', base: note('r1', 'T', undefined, [p('a', 'one')]), v: 2, at: 0, sent: [made, gone]})
  await settle('note', 'n1', note('r3', 'T2', 'B', [p('a', 'one'), p('n', 'new')]), () => 'apply')
  const n = d.stores.notes.get('n1') as Note
  assert.deepEqual([n.title, n.body?.blocks.map(blockText)], ['T2', ['one']])
})

test('a push that landed under newer typing is forgotten with its base: catch-up and ack both clear sent', async () => {
  const d = newDevice(ME)
  use(d)
  const landed = note('r1', 'T', ME, [p('a', 'one')])
  d.stores.notes.set('n1', note('r1', 'T', ME, [p('a', 'one more')]))
  d.stores.outbox.set('n1', {id: 'n1', base: note('r0', 'T'), v: 2, at: 0, sent: [landed]})
  await settle('note', 'n1', {...landed, _rev: 'r2'}, () => 'apply')
  const caught = d.stores.outbox.get('n1') as {base: Note; sent?: Note[]}
  assert.deepEqual([caught.base._rev, caught.sent], ['r2', undefined])
  d.stores.outbox.set('n1', {...caught, v: 3, sent: [note('r2', 'T', ME, [p('a', 'one more')])]})
  await ack({id: 'n1', base: caught.base, v: 2, at: 0}, note('r3', 'T', ME, [p('a', 'one more')]))
  const acked = d.stores.outbox.get('n1') as {base: Note; sent?: Note[]}
  assert.deepEqual([acked.base._rev, acked.sent], ['r3', undefined])
})

test('a push refused before the base moved on never counts as landed later: another writer going back to its old value keeps that value', async () => {
  const d = newDevice(ME)
  use(d)
  const tagged = (n: Note, tags: string[]) => ({...n, tags})
  const stale = tagged(note('r2', 'T', ME, [p('a', 'one more')]), ['r2'])
  d.stores.notes.set('n1', stale)
  d.stores.outbox.set('n1', {id: 'n1', base: tagged(note('r2', 'T', 'raw', [p('a', 'one')]), ['r2']), v: 2, at: 0, sent: [stale]})
  await settle('note', 'n1', tagged(note('r4', 'T', 'raw', [p('a', 'one')]), ['a1', 'r3']), () => 'apply')
  await settle('note', 'n1', tagged(note('r5', 'T', 'A', [p('a', 'one')]), ['r2']), () => 'apply')
  const n = d.stores.notes.get('n1') as Note
  assert.deepEqual([n.tags, n.body?.blocks.map(blockText)], [['r2'], ['one more']])
})

test('a new server revision wakes a backed-off edit', async () => {
  const d = newDevice(ME)
  use(d)
  const base = note('r1', 'T')
  const mine = {...base, title: 'Typed offline'}
  const sent: Entry = {id: 'n1', base, v: 1, at: 0, sent: [mine], failed: {n: 6, retryAt: Date.now() + 120_000, why: 'offline'}}
  d.stores.notes.set('n1', mine)
  d.stores.outbox.set('n1', sent)
  const changes: Change[] = []
  const off = onChange((change) => changes.push(change))
  try {
    await settle('note', 'n1', {...base, _rev: 'r2', tags: ['river']}, () => 'apply', false)
    const rebased = d.stores.outbox.get('n1') as Entry
    assert.deepEqual([rebased.base?._rev, rebased.v, rebased.sent, rebased.failed], ['r2', 1, undefined, undefined])
    assert.deepEqual(changes, [{kind: 'remote', ids: ['n1'], queued: true}])
  } finally {
    off()
  }
})

test('an older push failure cannot delay an edit after its server revision changed', async () => {
  const d = newDevice(ME)
  use(d)
  const base = note('r1', 'T')
  const mine = {...base, title: 'Typed offline'}
  const sent: Entry = {id: 'n1', base, v: 1, at: 0, sent: [mine]}
  d.stores.notes.set('n1', mine)
  d.stores.outbox.set('n1', sent)
  await settle('note', 'n1', {...base, _rev: 'r2', tags: ['river']}, () => 'apply')
  const rebased = d.stores.outbox.get('n1') as Entry
  assert.deepEqual([rebased.base?._rev, rebased.v], ['r2', 1])
  await fail(sent, 'late failure for r1')
  assert.deepEqual(d.stores.outbox.get('n1'), rebased)
})

test('fetching the same revision keeps in-flight push evidence and backoff', async () => {
  const d = newDevice(ME)
  use(d)
  const base = note('r1', 'T')
  const mine = {...base, title: 'Typed offline'}
  const sent: Entry = {id: 'n1', base, v: 1, at: 0, sent: [mine], failed: {n: 1, retryAt: 12345, why: 'offline'}}
  d.stores.notes.set('n1', mine)
  d.stores.outbox.set('n1', sent)
  await settle('note', 'n1', base, () => 'apply')
  assert.deepEqual(d.stores.outbox.get('n1'), sent)
})

test('keeping or dismissing a version already gone leaves the replica and outbox alone', async () => {
  const d = newDevice(ME)
  use(d)
  const current = {...note('r2', 'Already resolved'), _gen: 3}
  d.stores.notes.set('n1', current)
  assert.equal(await keepVersion('n1', 'gone', {title: 'Older view'}), false, 'a keep that changed nothing says so')
  assert.deepEqual(d.stores.notes.get('n1'), current)
  assert.equal(d.stores.outbox.size, 0)
  assert.equal(await dismissVersion('n1', 'gone'), false, 'a dismiss that changed nothing says so')
  assert.deepEqual(d.stores.notes.get('n1'), current)
  assert.equal(d.stores.outbox.size, 0)
})

test('keeping or dismissing a version that is still there says it did', async () => {
  const d = newDevice(ME)
  use(d)
  const held = (key: string) => ({_key: key, by: 'B', at: AT, title: 'Theirs', clash: ['title']})
  d.stores.notes.set('n1', {...note('r2', 'Mine'), conflicts: [held('a'), held('b')]})
  assert.equal(await dismissVersion('n1', 'b'), true)
  assert.deepEqual((d.stores.notes.get('n1') as Note).conflicts?.map((c) => c._key), ['a'])
  assert.equal(await keepVersion('n1', 'a', {title: 'Mine'}), true)
  assert.deepEqual([(d.stores.notes.get('n1') as Note).title, (d.stores.notes.get('n1') as Note).conflicts ?? []], ['Theirs', []])
  assert.equal(await dismissVersion('n1', 'b'), false, 'the same press again finds nothing to do')
})
