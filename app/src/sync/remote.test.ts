import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test} from 'node:test'

const serverFn = 'data:text/javascript,' + encodeURIComponent(`
  export const createServerFn = () => ({
    validator: (validate) => ({
      handler: (run) => ({data}) => run({data: validate(data)}),
    }),
    handler: (run) => run,
  })
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@tanstack/react-start') return {url: serverFn, shortCircuit: true}
    if (specifier === './session' && context.parentURL?.endsWith('/server/barkpark.ts')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false', shortCircuit: true}
    }
    return next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {pushMutations} = await import('./remote.ts')
hooks.deregister()

test('a malformed delete rejects the whole RPC before contacting Barkpark', async (t) => {
  const env = process.env
  process.env = {BARKPARK_URL: 'https://backend.invalid'}
  t.after(() => { process.env = env })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({result: {documents: []}}))
  const create = {create: {_id: 'n2', _type: 'note'}}
  for (const bad of [{force: 'false'}, {ifRevisionID: null}, {id: 'n1,n2'}]) {
    const deleteNote = {delete: {id: 'n1', type: 'note', ...bad}}
    assert.equal((await pushMutations({data: {mutations: [create, deleteNote]}})).status, 400)
  }
  assert.equal(fetch.mock.callCount(), 0)
  const deletion = {delete: {id: 'n1', type: 'note', ifRevisionID: 'r1', force: false}}
  assert.deepEqual(await pushMutations({data: {mutations: [deletion]}}), {status: 200, docs: [null]})
  assert.equal(fetch.mock.callCount(), 1)
})
