import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {SETTLE_MS} from './cursor.ts'
import type {Frame} from './stream.ts'

const {openFeed} = await import('./feed.ts')

const frame = (eventId: number): Frame => {
  const id = `notebook-${eventId}`
  return {eventId, mutation: 'create', type: 'notebook', documentId: id, rev: 'r1', previousRev: null, result: {_id: id, _type: 'notebook', _rev: 'r1'}}
}

test('malformed frame revisions leave the document and resume cursor untouched', async (t) => {
  const {rev, ...withoutRev} = frame(2)
  const cases = {
    missing: withoutRev,
    empty: {...withoutRev, rev: ''},
    numeric: {...withoutRev, rev: 1},
    mismatched: {...withoutRev, rev: `${rev}-other`},
  }
  for (const [name, malformed] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const device = newDevice('malformed-revision')
      const meta = device.stores.meta
      meta.set('cursor', 1)
      use(device)
      const now = t.mock.method(performance, 'now', () => 0)
      const feed = await openFeed(() => assert.fail('malformed frame reached settlement'))
      t.after(() => feed.close())
      await assert.rejects(feed.onFrame(malformed as Frame), /invalid mutation frame/)
      now.mock.mockImplementation(() => SETTLE_MS)
      await feed.close()
      assert.equal(device.stores.notebooks.size, 0)
      assert.equal(meta.get('cursor'), 1)
      assert.deepEqual(meta.get('seen'), [])
    })
  }
})

test('a failed apply stops queued frames from advancing the resume cursor', async (t) => {
  const device = newDevice('failed-apply')
  const meta = device.stores.meta
  meta.set('cursor', 1)
  use(device)
  const now = t.mock.method(performance, 'now', () => 0)
  const notebooks = device.stores.notebooks
  const get = notebooks.get.bind(notebooks)
  t.mock.method(notebooks, 'get', (id: string) => {
    if (id === 'notebook-2') throw new Error('disk unavailable')
    return get(id)
  })
  const feed = await openFeed(() => {})
  t.after(() => feed.close())
  await feed.onFrame(frame(3))
  now.mock.mockImplementation(() => SETTLE_MS + 1)
  feed.onFrame(frame(2))
  feed.onFrame(frame(4))
  await assert.rejects(feed.drained(), /disk unavailable/)
  await feed.close()
  assert.deepEqual([...notebooks.keys()], ['notebook-3'])
  assert.equal(meta.get('cursor'), 1)
  assert.deepEqual(meta.get('seen'), [3])
})

test('a replayed frame can settle after reconnect without being applied twice', async (t) => {
  const device = newDevice('replayed-frame')
  const meta = device.stores.meta
  meta.set('cursor', 1)
  meta.set('seen', [2])
  use(device)
  const now = t.mock.method(performance, 'now', () => 0)
  const feed = await openFeed(() => {})
  t.after(() => feed.close())
  feed.onFrame(frame(2))
  await feed.drained()
  now.mock.mockImplementation(() => SETTLE_MS)
  await feed.close()
  assert.equal(device.stores.notebooks.size, 0)
  assert.equal(meta.get('cursor'), 2)
  assert.deepEqual(meta.get('seen'), [])
})
