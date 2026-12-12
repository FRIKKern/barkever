import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {seal} from './seal.ts'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    const loaded = next(url, context)
    return url.endsWith('/server/session.ts') ? {...loaded, source: String(loaded.source).replaceAll('import.meta.env.DEV', 'false')} : loaded
  },
})
const {COOKIE, currentReplica, movedFrom, movedOrStale, whoAmI} = await import('./session.ts')
hooks.deregister()

const SECRET = 's'.repeat(32)

function server(t: TestContext, status = 200) {
  const prior = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid', BARKPARK_DATASET: 'notes', BARKEVER_SESSION_SECRET: SECRET}
  t.after(() => { process.env = prior })
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /\/v1\/auth\/me$/)
    return new Response(null, {status})
  })
}

const cookieFor = (email: string) => `${COOKIE}=${seal({email, token: `token-of-${email.split('@')[0]}`, exp: 4_000_000_000}, SECRET)}`
const asRequest = (run: () => Promise<unknown>, cookie?: string) =>
  requestHandler(async () => Response.json(await run()))(new Request('https://barkever.invalid', {headers: cookie ? {cookie} : {}}), undefined)

test('who-am-I answers carry private, no-store for a signed-in and a signed-out browser', async (t) => {
  server(t)
  const signedIn = await asRequest(whoAmI, cookieFor('alice@example.invalid'))
  assert.equal(signedIn.headers.get('cache-control'), 'private, no-store')
  assert.equal((await signedIn.json()).email, 'alice@example.invalid')
  assert.equal((await asRequest(whoAmI)).headers.get('cache-control'), 'private, no-store')
})

test('a denied session answers null with private, no-store', async (t) => {
  server(t, 401)
  const denied = await asRequest(whoAmI, cookieFor('alice@example.invalid'))
  assert.equal(denied.headers.get('cache-control'), 'private, no-store')
  assert.equal(await denied.json(), null)
})

test('the manifest names the account of the cookie it was read with, so a tab can tell another account’s answer', async (t) => {
  server(t)
  const alice = await (await asRequest(whoAmI, cookieFor('alice@example.invalid'))).json()
  const replicas = await Promise.all(['alice@example.invalid', 'bob@example.invalid'].map(async (email) => (await asRequest(currentReplica, cookieFor(email))).json()))
  assert.equal(replicas[0], alice.replica)
  assert.notEqual(replicas[1], alice.replica)
  assert.equal(await (await asRequest(currentReplica)).json(), null)
})

test('a sync request passes only with the replica key of the cookie it came with', async (t) => {
  server(t)
  const alice = await (await asRequest(currentReplica, cookieFor('alice@example.invalid'))).json()
  const bob = await (await asRequest(currentReplica, cookieFor('bob@example.invalid'))).json()
  const moved = async (replica: unknown, cookie?: string) => (await asRequest(async () => (await movedFrom(replica)) ?? 'same', cookie)).json()
  assert.equal(await moved(alice, cookieFor('alice@example.invalid')), 'same')
  assert.deepEqual(await moved(alice, cookieFor('bob@example.invalid')), {moved: bob})
  for (const replica of [undefined, null, '']) assert.deepEqual(await moved(replica, cookieFor('alice@example.invalid')), {moved: alice})
  assert.deepEqual(await moved(alice), {moved: null})
})

test('a prefs call from a tab running older code, which names no replica, fails instead of answering', async (t) => {
  server(t)
  const alice = await (await asRequest(currentReplica, cookieFor('alice@example.invalid'))).json()
  const bob = await (await asRequest(currentReplica, cookieFor('bob@example.invalid'))).json()
  const check = async (replica: unknown, cookie?: string) => (await asRequest(async () => (await movedOrStale(replica).catch(() => 'stale' as const)) ?? 'same', cookie)).json()
  assert.equal(await check(alice, cookieFor('alice@example.invalid')), 'same')
  assert.deepEqual(await check(alice, cookieFor('bob@example.invalid')), {moved: bob})
  assert.deepEqual(await check('', cookieFor('alice@example.invalid')), {moved: alice})
  for (const replica of [undefined, null]) assert.equal(await check(replica, cookieFor('alice@example.invalid')), 'stale')
})
