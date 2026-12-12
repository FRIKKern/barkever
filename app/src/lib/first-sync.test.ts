import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {SETTLE_MS} from '../sync/cursor.ts'
import type {Frame} from '../sync/stream.ts'

const {hasSynced, markSynced, SYNCED} = await import('./first-sync.ts')
const {openFeed} = await import('../sync/feed.ts')

const frame = (eventId: number): Frame => {
  const id = `notebook-${eventId}`
  return {eventId, mutation: 'create', type: 'notebook', documentId: id, rev: 'r1', previousRev: null, result: {_id: id, _type: 'notebook', _rev: 'r1'}}
}

test('a device that has never caught up with Barkpark has not synced', async () => {
  use(newDevice('fresh'))
  assert.equal(await hasSynced(), false)
})

test('a resume cursor alone, even event 0, does not mean this device has synced', async () => {
  for (const cursor of [0, 41, null]) {
    const device = newDevice(`cursor-${cursor}`)
    device.stores.meta.set('cursor', cursor)
    use(device)
    assert.equal(await hasSynced(), false)
  }
  const marked = newDevice('cursor-and-mark')
  marked.stores.meta.set('cursor', 41)
  marked.stores.meta.set(SYNCED, true)
  use(marked)
  assert.equal(await hasSynced(), true)
})

test('a first catch-up longer than a minute that drops, reloads or goes offline leaves a cursor but not a synced device', async (t) => {
  const device = newDevice('long-first-pull')
  use(device)
  const now = t.mock.method(performance, 'now', () => 0)
  const feed = await openFeed(() => {})
  for (let id = 1; id <= 3; id++) await feed.onFrame(frame(id))
  now.mock.mockImplementation(() => SETTLE_MS + 1)
  await feed.onFrame(frame(4))
  await feed.close()
  assert.equal(device.stores.meta.get('cursor'), 3, 'the feed saved a resume cursor mid catch-up')
  assert.equal(device.stores.meta.get(SYNCED), undefined)
  assert.equal(await hasSynced(), false, 'most notes may still be missing, so the pane must not say there are none')
})

test('catching up once is remembered, so an account with no events or a cursor not yet saved still counts as synced', async () => {
  const device = newDevice('caught-up')
  use(device)
  await markSynced()
  assert.equal(device.stores.meta.get(SYNCED), true)
  assert.equal(device.stores.meta.get('cursor'), undefined)
  assert.equal(await hasSynced(), true)
})
