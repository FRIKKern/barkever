import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'

type Tab = typeof import('./local-copy.ts') & {left: number}

let opened = 0
async function tab(t: TestContext, replica: string): Promise<Tab> {
  const path = `./local-copy.ts?tab=${++opened}`
  const module = (await import(path)) as typeof import('./local-copy.ts')
  const it = Object.assign(Object.create(null), module, {left: 0}) as Tab
  t.after(module.joinAccount(replica, () => it.left++))
  return it
}

const heard = () => delay(20)

test('signing out in one tab closes the open notes in every other tab', async (t) => {
  const [here, other, third] = [await tab(t, 'alice'), await tab(t, 'alice'), await tab(t, 'alice')]
  await heard()
  assert.deepEqual([here.left, other.left, third.left], [0, 0, 0])
  here.announceSignOut()
  await heard()
  assert.deepEqual([here.left, other.left, third.left], [0, 1, 1])
  assert.equal(other.isClosed(), true)
})

test('opening another account in one tab closes every tab still showing the previous account', async (t) => {
  const [first, second] = [await tab(t, 'alice'), await tab(t, 'alice')]
  const stopped: string[] = []
  first.onClose(() => stopped.push('sync'))
  await heard()
  const next = await tab(t, 'bob')
  await heard()
  assert.deepEqual([first.left, second.left, next.left], [1, 1, 0])
  assert.deepEqual(stopped, ['sync'])
})

test('a local copy never reads Synced before a server round with the same account', async (t) => {
  const [syncing, watching] = [await tab(t, 'alice'), await tab(t, 'alice')]
  await heard()
  const status = (it: Tab) => it.syncStatus('online', 0, it.isLocalCopy())
  assert.equal(status(syncing), 'Synced')
  syncing.lostContact()
  watching.lostContact()
  assert.equal(syncing.syncStatus('offline', 2, syncing.isLocalCopy()), 'Offline · 2 to sync')
  assert.equal(status(syncing), 'Local copy — not synced')

  const before = syncing.contactSince()
  syncing.lostContact()
  syncing.confirmedSince(before)
  await heard()
  assert.equal(status(syncing), 'Local copy — not synced', 'contact lost again during the round')
  assert.equal(status(watching), 'Local copy — not synced')

  syncing.accountMoved('bob')
  syncing.confirmedSince(syncing.contactSince())
  await heard()
  assert.equal(status(syncing), 'Local copy — not synced', 'a round answered for another account')
  assert.equal(syncing.left, 1)
  assert.equal(watching.left, 1)
})

test('a server round for the same account clears the mark in this tab and in its other tabs', async (t) => {
  const [syncing, watching] = [await tab(t, 'alice'), await tab(t, 'alice')]
  await heard()
  const status = (it: Tab) => it.syncStatus('online', 0, it.isLocalCopy())
  syncing.lostContact()
  watching.lostContact()
  syncing.confirmedSince(syncing.contactSince())
  await heard()
  assert.deepEqual([status(syncing), status(watching)], ['Synced', 'Synced'])
  assert.deepEqual([syncing.left, watching.left], [0, 0])
})

for (const [name, path, search, went] of [
  ['a tab on a note goes to sign in and will come back to the note', '/', '?n=tide', ['/sign-in?redirect=%2F%3Fn%3Dtide']],
  ['a tab already on the sign-in page is not loaded again, so it keeps the page to return to', '/sign-in', '?redirect=%2F%3Fn%3Dtide', []],
] as const) {
  test(`when the account’s sign-in is found ended, ${name}`, async (t) => {
    const replaced: string[] = []
    const was = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', {value: {pathname: path, search, replace: (to: string) => void replaced.push(to)}, configurable: true})
    t.after(() => (was ? Object.defineProperty(globalThis, 'location', was) : Reflect.deleteProperty(globalThis, 'location')))
    const module = (await import(`./local-copy.ts?tab=${++opened}` as string)) as typeof import('./local-copy.ts')
    t.after(module.joinAccount(`ended-${opened}`))
    const stopped = t.mock.fn()
    module.onClose(stopped)
    module.accountMoved(null)
    module.accountMoved(null)
    assert.deepEqual(replaced, went)
    assert.equal(module.isClosed(), true, 'sync stops either way')
    assert.equal(stopped.mock.callCount(), 1)
  })
}
