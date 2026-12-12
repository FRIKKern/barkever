import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer, asked, signInElsewhere} from '../chaos/fake-remote.ts'
import {syncPage} from '../chaos/sync-page.ts'
import {isClosed} from '../lib/local-copy.ts'

const {startSync} = await import('./engine.ts')

test('catch-up stops at a manifest for another account before reading or writing any note', async (t) => {
  const {sources, advance} = syncPage(t)
  const d = newDevice('alice')
  use(d)
  const theirs = {_id: 'bobs-note', _type: 'note', _rev: 'b1', title: 'Bob’s plans'}
  answer({
    mutate: async () => assert.fail('unexpected push'),
    docs: async () => [theirs],
    manifest: async () => ({note: [{id: theirs._id, rev: theirs._rev}], notebook: []}),
  })

  startSync()
  await advance(0)
  const [open] = sources
  signInElsewhere('chaos-bob')
  open.welcome()
  await advance(50)
  await advance(0)

  assert.deepEqual(asked, ['manifest'])
  assert.deepEqual([d.stores.notes.size, d.stores.notebooks.size, d.stores.outbox.size], [0, 0, 0])
  assert.equal(open.closed, true)
  assert.equal(isClosed(), true)
  await advance(2000)
  assert.equal(sources.length, 1)
})
