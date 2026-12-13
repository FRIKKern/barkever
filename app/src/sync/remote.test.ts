import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {newDevice, replicaKey, use} from '../chaos/fake-db.ts'

const serverFn = 'data:text/javascript,' + encodeURIComponent(`
  export const createServerFn = () => ({
    validator: (validate) => ({
      handler: (run) => ({data}) => run({data: validate(data)}),
    }),
    handler: (run) => run,
  })
`)
const requestContext = 'data:text/javascript,' + encodeURIComponent(`
  export let signal = new AbortController().signal
  export const useSignal = (next) => { signal = next }
  export const getRequest = () => ({signal})
`)
const session = 'data:text/javascript,' + encodeURIComponent(`
  import {replicaKey} from ${JSON.stringify(new URL('../chaos/fake-db.ts', import.meta.url).href)}
  export const sessionToken = () => "fixture-session", sharedToken = () => false, currentReplica = async () => replicaKey()
  export const movedFrom = async (replica) => replica === replicaKey() ? undefined : {moved: "fixture-other-account"}
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@tanstack/react-start') return {url: serverFn, shortCircuit: true}
    if (specifier === '@tanstack/react-start/server') return {url: requestContext, shortCircuit: true}
    if ((specifier === './session' && /\/server\/(barkpark|sync)\.ts$/.test(context.parentURL ?? '')) || (specifier === '../server/session' && context.parentURL?.endsWith('/sync/remote.ts'))) {
      return {url: session, shortCircuit: true}
    }
    const found = next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
    return found.url.endsWith('/replica/db.ts') ? {...found, url: new URL('../chaos/fake-db.ts', import.meta.url).href} : found
  },
})
const {pullDocs, pushMutations} = await import('./remote.ts')
const {push} = await import('./push.ts')
const {useSignal} = await import(requestContext) as {useSignal: (signal: AbortSignal) => void}
hooks.deregister()

const lookup = (documents: unknown, hasMore = false) => ({result: {documents, hasMore}})

test('a malformed delete rejects the whole RPC before contacting Barkpark', async (t) => {
  use(newDevice('malformed-delete'))
  const env = process.env
  process.env = {BARKPARK_URL: 'https://backend.invalid'}
  t.after(() => { process.env = env })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(lookup([])))
  const create = {create: {_id: 'n2', _type: 'note'}}
  for (const bad of [{force: 'false'}, {ifRevisionID: null}, {id: 'n1,n2'}]) {
    const deleteNote = {delete: {id: 'n1', type: 'note', ...bad}}
    assert.equal((await pushMutations({data: {mutations: [create, deleteNote], replica: replicaKey()}})).status, 400)
  }
  assert.equal(fetch.mock.callCount(), 0)
  const deletion = {delete: {id: 'n1', type: 'note', ifRevisionID: 'r1', force: false}}
  assert.deepEqual(await pushMutations({data: {mutations: [deletion], replica: replicaKey()}}), {status: 200, docs: [null]})
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(await pullDocs({data: {type: 'note', ids: ['n1'], replica: replicaKey()}}), [])
})

test('an invalid lookup keeps queued deletes and rejects refetches', async (t) => {
  const env = process.env
  process.env = {BARKPARK_URL: 'https://backend.invalid'}
  t.after(() => { process.env = env })
  const row = {_id: 'n1', _type: 'note', _rev: 'r1'}
  const entry = {id: row._id, base: row, v: 1, at: 0, delete: true}
  const cases = {
    'empty string documents': lookup(''),
    'null documents': lookup(null),
    'object documents': lookup({}),
    'missing documents': {result: {hasMore: false}},
    'null result': {result: null},
    'missing hasMore': {result: {documents: []}},
    'more pages': lookup([], true),
    'null row after a valid row': lookup([row, null]),
    'missing row ID': lookup([{_type: 'note', _rev: 'r1'}]),
    'unexpected row ID': lookup([{...row, _id: 'n2'}]),
    'duplicate row ID': lookup([row, row]),
    'wrong row type': lookup([{...row, _type: 'notebook'}]),
    'missing row revision': lookup([{_id: 'n1', _type: 'note'}]),
    'empty row revision': lookup([{...row, _rev: ''}]),
  }
  for (const [name, reply] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) => Response.json(reply))
      await t.test('delete lookup', async () => {
        const d = newDevice('invalid-delete-lookup')
        use(d)
        d.stores.outbox.set(entry.id, entry)
        await assert.rejects(push(), /invalid lookup reply/)
        assert.deepEqual([...d.stores.outbox.values()], [entry])
      })
      await t.test('refetch lookup', async () => {
        await assert.rejects(pullDocs({data: {type: 'note', ids: [row._id], replica: replicaKey()}}), /invalid lookup reply/)
      })
      assert.deepEqual(fetch.mock.calls.map(({arguments: [, init]}) => init?.method), ['GET', 'GET'])
    })
  }
})

test('each dispatched draft and published delete needs an exact Barkpark receipt before the batch clears', async (t) => {
  const env = process.env
  process.env = {BARKPARK_URL: 'https://backend.invalid'}
  t.after(() => { process.env = env })
  const d = newDevice('delete-receipts')
  use(d)
  const row = (_id: string) => ({_id, _type: 'note', _rev: `rev-${_id}`})
  const entries = ['n1', 'n2', 'already-gone'].map((id) => ({id, base: row(id === 'n1' ? 'drafts.n1' : id), v: 1, at: 0, delete: true}))
  for (const entry of entries) d.stores.outbox.set(entry.id, entry)
  const ids = ['drafts.n1', 'n1', 'n2']
  const [draft, published, next] = ids.map((id) => ({id, operation: 'delete'}))
  let reply: unknown
  const posted: string[][] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json(lookup(ids.map(row)))
    posted.push(JSON.parse(String(init.body)).mutations.map((m: {delete: {id: string}}) => m.delete.id))
    return Response.json(reply)
  })
  const malformed = [
    {}, {results: [draft, next]}, {results: [draft, published, next, next]},
    {results: [published, draft, next]}, {results: [draft, draft, next]},
    {results: [draft, {...published, operation: 'patch'}, next]}, {results: [draft, null, next]},
  ]
  for (const body of malformed) {
    reply = body
    const error = await push().then(() => undefined, (e: unknown) => e)
    assert.deepEqual([...d.stores.outbox.values()], entries, JSON.stringify(body))
    assert.match(String(error), /invalid mutation reply/)
  }
  reply = {results: [draft, published, next]}
  assert.equal(await push(), undefined)
  assert.equal(d.stores.outbox.size, 0)
  assert.deepEqual(posted, Array.from({length: malformed.length + 1}, () => ids))
})

test('sync RPCs bound stalled Barkpark response bodies across delete lookup and mutation', async (t) => {
  const env = process.env
  process.env = {BARKPARK_URL: 'https://backend.invalid'}
  t.after(() => { process.env = env })
  t.mock.timers.enable({apis: ['setTimeout']})
  const timeout = new DOMException('Timed out', 'TimeoutError')
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(timeout), ms)
    return controller.signal
  })
  const request = new AbortController()
  useSignal(request.signal)
  t.after(() => useSignal(new AbortController().signal))
  const row = {_id: 'n1', _type: 'note', _rev: 'r1'}
  const calls: (AbortSignal | null | undefined)[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const {signal} = init
    calls.push(signal)
    if (calls.length === 1) return Response.json(lookup([row]))
    const response = new Response()
    response.json = () => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), {once: true}))
    return response
  })

  const deletion = pushMutations({data: {mutations: [{delete: {id: 'n1', type: 'note'}}], replica: replicaKey()}})
  await setImmediate()
  assert.equal(calls.length, 2)
  assert.ok(calls[0])
  assert.equal(calls[0], calls[1])
  const expired = assert.rejects(deletion, {name: 'TimeoutError'})
  t.mock.timers.tick(15_000)
  await expired

  const read = pullDocs({data: {type: 'note', ids: ['n1'], replica: replicaKey()}})
  await setImmediate()
  const canceled = assert.rejects(read, {name: 'AbortError'})
  request.abort()
  await canceled
})

test('a push or read carrying another account’s replica key never reaches Barkpark and names the account instead', async (t) => {
  use(newDevice('alice'))
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('reached Barkpark'))
  const create = {create: {_id: 'n2', _type: 'note'}}
  for (const replica of ['chaos-bob', undefined]) {
    assert.deepEqual(await pushMutations({data: {mutations: [create], replica} as {mutations: unknown[]; replica: string}}), {status: 409, docs: [], moved: 'fixture-other-account'})
    assert.deepEqual(await pullDocs({data: {type: 'note', ids: ['n1'], replica} as {type: 'note'; ids: string[]; replica: string}}), {moved: 'fixture-other-account'})
  }
  assert.equal(fetch.mock.callCount(), 0)
})
