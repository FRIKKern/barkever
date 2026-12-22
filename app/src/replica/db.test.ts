import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {replicaName} from './name.ts'

const fake = 'data:text/javascript,' + encodeURIComponent(`
  export let attempts = 0
  export async function openDB(name) {
    if (++attempts === 1) throw new Error('storage temporarily unavailable')
    return {name}
  }
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'idb' ? {url: fake, shortCircuit: true} : next(specifier === './stars' ? './stars.ts' : specifier, context)
  },
})
const {db, nameReplica} = await import('./db.ts')
hooks.deregister()

test('each account and dataset gets its own replica, and the name does not spell the email', async () => {
  const a = await replicaName('ada@example.test', 'production')
  assert.equal(a, await replicaName('ada@example.test', 'production'))
  assert.notEqual(a, await replicaName('bob@example.test', 'production'))
  assert.notEqual(a, await replicaName('ada@example.test', 'fixtures'))
  assert.notEqual(a, await replicaName(null, 'production'))
  assert.match(a, /^barkever-[0-9a-f]{24}$/)
  assert.ok(!a.includes('ada'))
})

test('a failed open can be retried and concurrent callers share the retry', async () => {
  nameReplica('barkever-test')
  await assert.rejects(db(), /storage temporarily unavailable/)
  const retry = db()
  assert.equal(db(), retry)
  assert.equal((await retry).name, 'barkever-test')
  assert.equal((await import(fake)).attempts, 2)
})
