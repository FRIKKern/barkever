import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {seal} from './seal.ts'
import {POST_LIMIT_MS, postSignOut} from '../ui/sign-out.ts'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    const loaded = next(url, context)
    return url.endsWith('/server/session.ts') ? {...loaded, source: String(loaded.source).replaceAll(/import\.meta\.env\.(DEV|PROD)/g, 'false')} : loaded
  },
})
const {COOKIE, currentReplica, movedFrom, movedOrStale, signOut, UPSTREAM_ABORT_MS, whoAmI} = await import('./session.ts')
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

const appCookieFor = (email: string) => `${COOKIE}=${seal({email, token: `token-of-${email.split('@')[0]}`, exp: 4_000_000_000, kind: 'app'}, SECRET)}`
const signedOut = (cookie: string) => requestHandler(async () => (await signOut(), new Response(null, {status: 303, headers: {location: '/sign-in'}})))(new Request('https://barkever.invalid/sign-out', {method: 'POST', headers: {cookie}}), undefined)
const cleared = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith(`${COOKIE}=;`) && /max-age=0|expires=thu, 01 jan 1970/i.test(c))

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
}

// Puts setTimeout and every AbortSignal.timeout (the server's Barkpark calls and the browser's
// sign-out request) on one fake clock, and records each abort limit asked for.
function fakeClock(t: TestContext) {
  t.mock.timers.enable({apis: ['setTimeout']})
  const limits: number[] = []
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    limits.push(ms)
    const stop = new AbortController()
    setTimeout(() => stop.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
    return stop.signal
  })
  return limits
}

const told = {password: 'DELETE /v1/auth/logout', app: 'DELETE /v1/auth/app-tokens/current'}

for (const [kind, cookie] of [['password', cookieFor], ['app', appCookieFor]] as const) {
  test(`a ${kind} sign-out with Barkpark answering after 5 s sends no 303 until Barkpark has ended the session`, async (t) => {
    server(t)
    fakeClock(t)
    const ended: string[] = []
    t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) =>
      new Promise((answer) => setTimeout(() => (ended.push(`${init.method} ${new URL(url).pathname}`), answer(new Response(null, {status: 204}))), 5000)),
    )
    let res = undefined as Response | undefined
    void Promise.resolve(signedOut(cookie('alice@example.invalid'))).then((r) => (res = r))
    await flush()
    t.mock.timers.tick(4999)
    await flush()
    assert.equal(res === undefined, true, 'the 303 went out while the cookie’s token still worked at Barkpark')
    t.mock.timers.tick(1)
    await flush()
    assert.deepEqual(ended, [told[kind]])
    assert.ok(res instanceof Response)
    assert.equal(res.status, 303)
    assert.ok(cleared(res), 'the session cookie is deleted')
  })

  test(`a ${kind} sign-out with Barkpark hanging still brings the browser the 303 that deletes the cookie, since its limit outlasts the server's abort`, async (t) => {
    server(t)
    const limits = fakeClock(t)
    const warned: string[] = []
    t.mock.method(console, 'warn', (line: string) => void warned.push(line))
    t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => new Promise((_, fail) => init.signal?.addEventListener('abort', () => fail(init.signal!.reason))))
    let answer = undefined as Response | undefined
    // The browser's fetch with redirect: 'manual', wired straight to the server's sign-out answer.
    const send = (_url: string, init: RequestInit) =>
      new Promise<Pick<Response, 'type' | 'ok'>>((ok, fail) => {
        init.signal?.addEventListener('abort', () => fail(init.signal!.reason))
        Promise.resolve(signedOut(cookie('alice@example.invalid'))).then((res) => ((answer = res), ok({type: res.status === 303 ? 'opaqueredirect' : 'default', ok: res.ok})), fail)
      })
    let posted = undefined as boolean | undefined
    void postSignOut(send).then((done) => (posted = done), () => (posted = false))
    await flush()
    t.mock.timers.tick(UPSTREAM_ABORT_MS - 1)
    await flush()
    assert.equal(answer === undefined, true, 'the 303 went out before Barkpark had ended the session or given up')
    assert.equal(posted === undefined, true)
    t.mock.timers.tick(1)
    await flush()
    assert.equal(posted, true, 'the browser gave up before the cookie deletion reached it')
    assert.ok(answer instanceof Response)
    assert.equal(answer.status, 303)
    assert.equal(answer.headers.get('location'), '/sign-in')
    assert.ok(cleared(answer), 'the session cookie is deleted')
    assert.deepEqual(limits, [POST_LIMIT_MS, UPSTREAM_ABORT_MS])
    assert.equal(warned.length, 1)
    assert.match(warned[0]!, /\(TimeoutError\)/)
    assert.doesNotMatch(warned[0]!, /token-of-|alice/)
  })
}

test('when Barkpark answers quickly, it has ended the session before the answer goes out', async (t) => {
  server(t)
  const ended: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    await new Promise((r) => setTimeout(r, 50))
    ended.push(`${init.method} ${new URL(url).pathname}`)
    return new Response(null, {status: 204})
  })
  const res = await signedOut(cookieFor('alice@example.invalid'))
  assert.deepEqual(ended, ['DELETE /v1/auth/logout'])
  assert.ok(cleared(res))
})

test('a refused or failed end at Barkpark is logged once, without the token', async (t) => {
  server(t)
  const warned: string[] = []
  t.mock.method(console, 'warn', (line: string) => void warned.push(line))
  for (const [answer, cookie] of [[() => Promise.resolve(new Response(null, {status: 500})), cookieFor], [() => Promise.reject(new TypeError('fetch failed')), appCookieFor]] as const) {
    t.mock.method(globalThis, 'fetch', answer)
    const res = await signedOut(cookie('alice@example.invalid'))
    assert.equal(res.status, 303)
    assert.ok(cleared(res))
  }
  assert.equal(warned.length, 2)
  assert.match(warned[0]!, /not confirmed it ended the session \(HTTP 500\)/)
  assert.match(warned[1]!, /not confirmed it revoked the app token \(TypeError\)/)
  for (const line of warned) assert.doesNotMatch(line, /token-of-|alice/)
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
