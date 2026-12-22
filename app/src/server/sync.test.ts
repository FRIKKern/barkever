import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'

const session = 'data:text/javascript,' + encodeURIComponent(`
  export const sessionToken = () => "fixture-session", sharedToken = () => false
  export const movedFrom = async (replica) => replica === "fixture-replica" ? undefined : {moved: "fixture-replica"}
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && /\/server\/(barkpark|sync)\.ts$/.test(context.parentURL ?? '')) {
      return {url: session, shortCircuit: true}
    }
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {counts, docsById, listen, manifest, mutate} = await import('./sync.ts')
hooks.deregister()

const note = {_id: 'packing', _type: 'note', _rev: 'r1'}
const draft = {...note, _id: 'drafts.packing', _rev: 'r2'}
const other = {...note, _id: 'tent'}
const remove = {delete: {type: 'note', id: note._id, ifRevisionID: draft._rev}}
const create = {create: other}
const page = (documents: unknown[], hasMore = false) => Response.json({result: {documents, hasMore}})

function backend(t: TestContext, ...replies: Response[]) {
  const prior = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid'}
  t.after(() => { process.env = prior })
  return t.mock.method(globalThis, 'fetch', async (_url: string, _init?: RequestInit) => {
    const reply = replies.shift()
    assert.ok(reply, 'unexpected fetch')
    return reply
  }).mock
}

test('an incomplete exact lookup cannot stand in for a missing document or an already-applied delete', async (t) => {
  const calls = backend(t, page([], true), page([draft], true))
  await assert.rejects(docsById('note', [note._id]), {status: 502, message: /invalid lookup reply/})
  await assert.rejects(mutate([remove]), {status: 502, message: /invalid lookup reply/})
  assert.equal(calls.callCount(), 2)
})

test('a manifest refuses an empty nonterminal page and counts need an explicit total', async (t) => {
  backend(t, page([], true), page([]), page([]), page([]))
  await assert.rejects(manifest(), /Barkpark.*query/)
  await assert.rejects(counts(), /Barkpark.*query/)
})

test('exact lookups reject malformed identity metadata and unexpected rows', async (t) => {
  backend(t, page([{...note, _rev: null}]), page([other]), Response.json({result: {documents: []}}), new Response('unavailable'))
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(docsById('note', [note._id]), {status: 502, message: /invalid lookup reply/})
  }
  await assert.rejects(docsById('note', [note._id]), {status: 502, message: /invalid JSON on GET .*query/})
})

test('an expanded delete keeps write results aligned and an absent delete is a no-op', async (t) => {
  const gone = {delete: {type: 'note', id: 'gone'}}
  const calls = backend(t, page([draft, note]), Response.json({results: [
    {id: draft._id, operation: 'delete'}, {id: note._id, operation: 'delete', document: note}, {document: other},
  ]}))
  assert.deepEqual(await mutate([gone, remove, create]), {status: 200, docs: [null, null, other]})
  const init = calls.calls[1].arguments[1]
  assert.deepEqual(JSON.parse(String(init?.body)).mutations, [
    {delete: {type: 'note', id: draft._id, ifRevisionID: draft._rev}},
    {delete: {type: 'note', id: note._id, ifRevisionID: note._rev}},
    create,
  ])
})

test('malformed mutation success never acknowledges deletes or acknowledges a different document', async (t) => {
  backend(t,
    page([draft, note]), Response.json({results: [{document: draft}]}),
    page([draft, note]), Response.json({results: [
      {id: draft._id, operation: 'delete'}, {id: note._id, operation: 'delete', document: draft},
    ]}),
    Response.json({results: [{document: note}]}),
    Response.json({results: [{document: null}]}),
  )
  for (const input of [[remove], [remove], [create], [create]]) {
    await assert.rejects(mutate(input), {status: 502, message: /Barkpark.*mutation/})
  }
})

test('a null or malformed refusal preserves its HTTP status for retry and conflict handling', async (t) => {
  backend(t, Response.json(null, {status: 412}), Response.json({error: {code: 7}}, {status: 429}))
  assert.deepEqual(await mutate([create]), {status: 412, docs: [], error: 'http 412'})
  assert.deepEqual(await mutate([create]), {status: 429, docs: [], error: 'http 429'})
})

test('a stream asked for with another account’s replica key never opens Barkpark’s stream and names the account instead', async (t) => {
  const calls = backend(t, new Response('event: welcome\ndata: {}\n\n'))
  for (const replica of ['someone-else', null]) {
    const refused = await listen('10', replica, new AbortController().signal)
    assert.equal(refused.headers.get('content-type'), 'text/event-stream')
    assert.equal(await refused.text(), 'event: moved\ndata: {"moved":"fixture-replica"}\n\n')
  }
  assert.equal(calls.callCount(), 0)
  const opened = await listen('10', 'fixture-replica', new AbortController().signal)
  assert.match(await opened.text(), /welcome/)
  assert.equal(calls.callCount(), 1)
  assert.equal(new Headers(calls.calls[0].arguments[1]?.headers).get('last-event-id'), '10')
})

for (const status of [403, 404]) {
  test(`Barkpark refusing the stream with ${status} is told apart from Barkpark not answering`, async (t) => {
    backend(t, new Response('no', {status}))
    const refused = await listen(null, 'fixture-replica', new AbortController().signal)
    assert.equal(refused.status, 200)
    assert.equal(refused.headers.get('content-type'), 'text/event-stream')
    assert.equal(await refused.text(), 'event: refused\ndata: {}\n\n')
  })
}

test('any other failed stream keeps its status', async (t) => {
  const statuses = [401, 429, 500, 503]
  backend(t, ...statuses.map((status) => new Response('no', {status})))
  for (const status of statuses) assert.equal((await listen(null, 'fixture-replica', new AbortController().signal)).status, status)
})
