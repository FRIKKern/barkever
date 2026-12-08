import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {newDevice, use} from '../chaos/fake-db.ts'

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
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@tanstack/react-start') return {url: serverFn, shortCircuit: true}
    if (specifier === '@tanstack/react-start/server') return {url: requestContext, shortCircuit: true}
    if (specifier === './session' && context.parentURL?.endsWith('/server/barkpark.ts')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false', shortCircuit: true}
    }
    const found = next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
    return found.url.endsWith('/replica/db.ts') ? {...found, url: new URL('../chaos/fake-db.ts', import.meta.url).href} : found
  },
})
const {pullDocs, pushMutations} = await import('./remote.ts')
const {push} = await import('./push.ts')
const {useSignal} = await import(requestContext) as {useSignal: (signal: AbortSignal) => void}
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
    if (init.method !== 'POST') return Response.json({result: {documents: ids.map(row)}})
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
    if (calls.length === 1) return Response.json({result: {documents: [row]}})
    const response = new Response()
    response.json = () => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), {once: true}))
    return response
  })

  const deletion = pushMutations({data: {mutations: [{delete: {id: 'n1', type: 'note'}}]}})
  await setImmediate()
  assert.equal(calls.length, 2)
  assert.ok(calls[0])
  assert.equal(calls[0], calls[1])
  const expired = assert.rejects(deletion, {name: 'TimeoutError'})
  t.mock.timers.tick(15_000)
  await expired

  const read = pullDocs({data: {type: 'note', ids: ['n1']}})
  await setImmediate()
  const canceled = assert.rejects(read, {name: 'AbortError'})
  request.abort()
  await canceled
})
