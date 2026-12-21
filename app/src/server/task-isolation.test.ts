import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {barkparkConfig} from './config.ts'
import {seal} from './seal.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && /\/server\/(barkpark|sync)\.ts$/.test(context.parentURL ?? '')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false, movedFrom = async () => undefined', shortCircuit: true}
    }
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {bpFetch} = await import('./barkpark.ts')
const {counts, docsById, listen, manifest, mutate} = await import('./sync.ts')
const {COOKIE, sessionToken, signIn} = await import('./session.ts')
hooks.deregister()

const origin = 'https://barkpark.invalid'
const base = `${origin}/w/barkever/p/default`
const note = {
  _id: 'packing', _type: 'note', _rev: 'r1', tags: ['guerrilla'],
  body: {blocks: [{id: 'list', type: 'list', task: true, items: [{text: 'Pack the tent', checked: false}]}]},
}

function backend(t: TestContext) {
  const prior = process.env
  process.env = {BARKPARK_URL: origin}
  t.after(() => { process.env = prior })
  return t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const documents = new URL(url).pathname.endsWith('/notebook') ? [] : [note]
    const mutation = init.body && JSON.parse(String(init.body)).mutations?.[0]
    return Response.json({results: [{id: note._id, operation: mutation && Object.keys(mutation)[0], document: note}], result: {documents, hasMore: false, total: documents.length}})
  }).mock
}

test('checklist writes and note sync use the same Barkever dataset', async (t) => {
  const calls = backend(t)
  process.env.BARKPARK_DATASET = 'production'
  const items = [{text: 'Pack the tent', checked: true}, {text: 'Pack a torch', checked: false}]
  const changed = {...note.body, blocks: [{...note.body.blocks[0], items}]}
  const writes = [{create: note}, {patch: {id: note._id, type: 'note', set: {body: changed}}}]
  for (const write of writes) assert.deepEqual((await mutate([write])).docs, [note])
  await mutate([{delete: {id: note._id, type: 'note'}}])
  assert.deepEqual(await docsById('note', [note._id]), [note])
  await manifest()
  await counts()
  await listen('4', 'fixture-replica', new AbortController().signal)

  const requests = calls.calls.map(({arguments: [url, init]}) => {
    assert.ok(typeof url === 'string' && init)
    assert.equal(init.redirect, 'error')
    return [init.method ?? 'GET', url.split('?')[0]]
  })
  const write = ['POST', `${base}/v1/data/mutate/production`]
  const read = ['GET', `${base}/v1/data/query/production/note`]
  const notebooks = ['GET', `${base}/v1/data/query/production/notebook`]
  assert.deepEqual(requests, [write, write, read, write, read, read, notebooks, read, notebooks, ['GET', `${base}/v1/data/listen/production`]])
  assert.deepEqual(calls.calls.slice(0, 2).map(({arguments: [, init]}) => JSON.parse(String(init?.body)).mutations), writes.map((write) => [write]))
})

test('sync stops before any request when a selector can escape the Barkever scope', async (t) => {
  const calls = backend(t)
  for (const [key, value, message] of [
    ['BARKPARK_WORKSPACE', 'guerrilla', /barkever/],
    ['BARKPARK_PROJECT', 'guerrilla', /default/],
    ['BARKPARK_DATASET', 'fixtures/../../../../../guerrilla', /dataset/i],
    ['BARKPARK_DATASET', 'fixtures%2F..', /dataset/i],
    ['BARKPARK_URL', 'ftp://barkpark.invalid', /server origin/],
    ['BARKPARK_URL', 'barkpark.invalid', /server origin/],
    ['BARKPARK_URL', `${origin}/w/guerrilla?path=`, /server origin/],
  ] as const) {
    await t.test(key + '=' + value, async (t) => {
      const env = process.env
      process.env = {...env, [key]: value}
      t.after(() => { process.env = env })
      await assert.rejects(mutate([{create: note}]), message)
      await assert.rejects(docsById('note', [note._id]), message)
      await assert.rejects(listen(null, 'fixture-replica', new AbortController().signal), message)
    })
  }
  assert.equal(calls.callCount(), 0)
})

test('only the exact barkever/default target syncs: case, padding and look-alike spellings stop before any request', async (t) => {
  const calls = backend(t)
  const outside = /Set BARKPARK_WORKSPACE to barkever and BARKPARK_PROJECT to default/
  const spellings = {
    BARKPARK_WORKSPACE: ['Guerrilla', 'GUERRILLA', ' guerrilla', 'guerrilla\n', ' ', 'Barkever', 'BARKEVER', ' barkever', 'barkever\t', 'bark\u0435ver', 'barkever-test', 'barkever/../guerrilla'],
    BARKPARK_PROJECT: ['Guerrilla', 'GUERRILLA', ' guerrilla', 'Default', 'DEFAULT', ' default', 'default\n', 'guerrilla/../default'],
  }
  for (const [key, values] of Object.entries(spellings)) {
    for (const value of values) {
      process.env = {BARKPARK_URL: origin, [key]: value}
      await assert.rejects(mutate([{create: note}]), outside, `${key}=${JSON.stringify(value)}`)
    }
  }
  const e2e = {BARKPARK_URL: origin, BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'barkever-test', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'e2e-20261221000000-111'}
  for (const scope of [{BARKPARK_WORKSPACE: 'guerrilla'}, {BARKPARK_WORKSPACE: 'Barkever-Test'}, {BARKPARK_WORKSPACE: ' barkever-test'}, {BARKPARK_WORKSPACE: undefined}, {BARKPARK_PROJECT: 'Default'}, {BARKPARK_PROJECT: undefined}]) {
    process.env = {...e2e, ...scope}
    await assert.rejects(mutate([{create: note}]), /barkever-test\/default/, JSON.stringify(scope))
  }
  for (const flag of ['true', ' 1', 'yes']) {
    process.env = {...e2e, BARKEVER_E2E: flag}
    await assert.rejects(mutate([{create: note}]), outside, `BARKEVER_E2E=${JSON.stringify(flag)}`)
  }
  assert.equal(calls.callCount(), 0)
})

test('Barkpark transport refuses task creates and paths out of the scoped API before fetch', (t) => {
  const calls = backend(t)
  const init = {method: 'POST', body: JSON.stringify({title: 'Pack the tent'})}
  for (const path of [
    '/v1/tasks',
    '/v1/boards/guerrilla/tasks',
    '/v1/data/mutate/../../../../../../../w/guerrilla/p/default/v1/tasks',
    '/v1/data/mutate/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/w/guerrilla/p/default/v1/tasks',
    '/v1/data/mutate/fixtures%2F..%2F..%2Ftasks',
  ]) {
    assert.throws(() => bpFetch(path, init), {status: 400}, path)
  }
  assert.equal(calls.callCount(), 0)
})

test('sync cannot read or write standalone tasks', async (t) => {
  const calls = backend(t)
  for (const type of ['task', '../../../../../guerrilla/p/default/v1/tasks']) {
    await assert.rejects(docsById(type, ['task-1']), /notes and notebooks/)
  }
  const task = {_id: 'task-1', _type: 'task'}
  const writes = [
    {create: task}, {createOrReplace: task}, {patch: {id: task._id, type: 'task'}}, {delete: {id: task._id, type: 'task'}},
    {create: note, createOrReplace: task}, {delete: {type: 'note', id: ''}}, {delete: {type: 'note', id: 1}}, {patch: null}, {}, null, 1,
  ]
  for (const write of writes) {
    assert.equal((await mutate([{create: note}, write])).status, 400, JSON.stringify(write))
  }
  assert.equal((await mutate({create: task})).status, 400)
  assert.equal(calls.callCount(), 0)
})

test('dev, production and the isolated E2E server resolve their own datasets', () => {
  assert.equal(barkparkConfig({BARKPARK_URL: `${origin}/`}).base, base)
  assert.equal(barkparkConfig({BARKPARK_URL: origin}).dataset, 'fixtures')
  const unset = {BARKPARK_URL: origin, BARKPARK_WORKSPACE: '', BARKPARK_PROJECT: '', BARKPARK_DATASET: ''}
  assert.equal(barkparkConfig(unset).base, base)
  assert.equal(barkparkConfig(unset).dataset, 'fixtures')
  const prod = {BARKPARK_URL: origin, BARKPARK_WORKSPACE: 'barkever', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'production'}
  assert.equal(barkparkConfig(prod).base, base)
  assert.equal(barkparkConfig(prod).dataset, 'production')
  const e2e = {...prod, BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'barkever-test', BARKPARK_DATASET: 'e2e-20261207000000-111'}
  assert.equal(barkparkConfig(e2e).base, `${origin}/w/barkever-test/p/default`)
  assert.equal(barkparkConfig(e2e).dataset, e2e.BARKPARK_DATASET)
  assert.throws(() => barkparkConfig({...e2e, BARKPARK_WORKSPACE: 'guerrilla'}), /barkever-test/)
})

test('sign-in requires an origin and sends credentials only to the auth route', async (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: `${origin}/v1/tasks?path=`}
  t.after(() => { process.env = prior })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({error: {code: 'invalid_credentials'}}, {status: 401}))
  const details = {email: 'sample@example.invalid', password: 'test-password'}
  await assert.rejects(signIn(details), /server origin/)
  assert.equal(fetch.mock.callCount(), 0)
  process.env.BARKPARK_URL = `${origin}/`
  assert.equal((await signIn(details)).ok, false)
  assert.equal(fetch.mock.calls[0].arguments[0], `${origin}/v1/auth/login`)
  assert.equal(fetch.mock.calls[0].arguments[1]?.redirect, 'error')
})

test('sign-in refuses malformed successful replies and keeps the MFA prompt', async (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: origin}
  t.after(() => { process.env = prior })
  let reply: unknown
  let status = 200
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply, {status}))
  const details = {email: 'sample@example.invalid', password: 'test-password'}
  for (const body of [null, {token: 1}, {token: {}}, {token: ' '}, {token: 'invalid\ntoken'}]) {
    reply = body
    assert.deepEqual(await signIn(details), {ok: false, mfa: false, message: 'Barkpark could not sign you in (200).'})
  }
  reply = {error: {code: 'mfa_required'}}
  status = 401
  assert.deepEqual(await signIn(details), {ok: false, mfa: true, message: 'Enter the code from your authenticator app.'})
})

test('only a valid unexpired session payload supplies a token from a signed cookie', async (t) => {
  const prior = process.env
  const secret = 's'.repeat(32)
  process.env = {BARKEVER_SESSION_SECRET: secret}
  t.after(() => { process.env = prior })
  t.mock.method(Date, 'now', () => 1000)
  const read = requestHandler(() => Response.json(sessionToken() ?? null))
  const payload = {email: 'sample@example.invalid', token: 'fixture-session', exp: 2}
  const fromCookie = async (value: object) => {
    const request = new Request('https://barkever.invalid', {headers: {cookie: `${COOKIE}=${seal(value, secret)}`}})
    return (await read(request, undefined)).json()
  }
  assert.equal(await fromCookie(payload), payload.token)
  for (const invalid of [{exp: 1}, {exp: '2'}, {exp: 2.5}, {token: ''}, {token: 'bad token'}, {email: ' '}]) {
    assert.equal(await fromCookie({...payload, ...invalid}), null)
  }
})
