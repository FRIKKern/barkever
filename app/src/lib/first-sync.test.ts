import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'

const {hasSynced, markSynced, SYNCED} = await import('./first-sync.ts')

test('a device that has never caught up with Barkpark has not synced', async () => {
  use(newDevice('fresh'))
  assert.equal(await hasSynced(), false)
})

test('a resume cursor, even event 0, means this device has synced before', async () => {
  for (const cursor of [0, 41]) {
    const device = newDevice(`cursor-${cursor}`)
    device.stores.meta.set('cursor', cursor)
    use(device)
    assert.equal(await hasSynced(), true)
  }
  const reset = newDevice('cursor-null')
  reset.stores.meta.set('cursor', null)
  use(reset)
  assert.equal(await hasSynced(), false)
})

test('catching up once is remembered, so an account with no events or a cursor not yet saved still counts as synced', async () => {
  const device = newDevice('caught-up')
  use(device)
  await markSynced()
  assert.equal(device.stores.meta.get(SYNCED), true)
  assert.equal(device.stores.meta.get('cursor'), undefined)
  assert.equal(await hasSynced(), true)
})
