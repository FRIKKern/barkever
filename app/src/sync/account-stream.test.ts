import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer, asked, signInElsewhere} from '../chaos/fake-remote.ts'
import {syncPage} from '../chaos/sync-page.ts'
import {isClosed} from '../lib/local-copy.ts'

const {startSync} = await import('./engine.ts')

test('another account signing in while the stream is open writes nothing into this account’s notes', async (t) => {
  const {sources, advance} = syncPage(t)
  const d = newDevice('alice')
  use(d)
  answer({mutate: async () => assert.fail('unexpected push'), docs: async () => assert.fail('unexpected read'), manifest: async () => ({note: [], notebook: []})})

  startSync()
  await advance(0)
  const [open] = sources
  assert.equal(open.url.pathname, '/api/listen')
  assert.deepEqual(Object.fromEntries(open.url.searchParams), {replica: 'chaos-alice'})
  open.welcome()
  await advance(50)
  await advance(0)
  assert.deepEqual(asked, ['manifest'])
  assert.equal(isClosed(), false)

  signInElsewhere('chaos-bob')
  open.fail()
  await advance(0)
  await advance(2000)
  const reopened = sources[1]
  assert.equal(reopened.url.searchParams.get('replica'), 'chaos-alice')
  reopened.moved('chaos-bob')
  const theirs = {_id: 'bobs-note', _type: 'note', _rev: 'b1', title: 'Bob’s plans'}
  reopened.send({eventId: 11, mutation: 'create', type: 'note', documentId: theirs._id, rev: theirs._rev, previousRev: null, result: theirs})
  await advance(2000)

  assert.deepEqual([d.stores.notes.size, d.stores.notebooks.size, d.stores.outbox.size], [0, 0, 0])
  assert.equal(reopened.closed, true)
  assert.equal(isClosed(), true)
  assert.equal(sources.length, 2)
  assert.deepEqual(asked, ['manifest'])
  assert.deepEqual([d.stores.meta.get('cursor'), d.stores.meta.get('seen')], [null, []])
})
