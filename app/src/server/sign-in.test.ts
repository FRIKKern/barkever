import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    const loaded = next(url, context)
    return url.endsWith('/server/session.ts') ? {...loaded, source: String(loaded.source).replaceAll(/import\.meta\.env\.(DEV|PROD)/g, 'false')} : loaded
  },
})
const {COOKIE, signIn} = await import('./session.ts')
hooks.deregister()

async function signingIn() {
  let result: Awaited<ReturnType<typeof signIn>> | undefined
  const response = await requestHandler(async () => {
    result = await signIn(details)
    return new Response()
  })(new Request('http://localhost/'), {})
  return {result, cookies: response.headers.getSetCookie()}
}

function barkpark(t: TestContext) {
  let answer: () => Promise<Response> = () => Promise.reject(new Error('no answer set'))
  let workspace: () => Promise<Response> = () => Promise.reject(new Error('no workspace answer set'))
  const calls: string[] = []
  const prior = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid', BARKPARK_DATASET: 'notes', BARKEVER_SESSION_SECRET: 's'.repeat(32)}
  t.after(() => void (process.env = prior))
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://barkpark.invalid', '').split('?')[0]!
    calls.push(`${init.method} ${path} ${new Headers(init.headers).get('authorization') ?? ''}`.trim())
    if (path === '/w/barkever/p/default/v1/data/query/notes/note') return workspace()
    if (path === '/v1/auth/logout') return new Response(null, {status: 204})
    assert.equal(path, '/v1/auth/login')
    return answer()
  })
  return Object.assign((next: () => Promise<Response>) => void (answer = next), {calls, opens: (next: () => Promise<Response>) => void (workspace = next)})
}

const details = {email: 'ada@example.invalid', password: 'correct horse'}
const PROBE = 'HEAD /w/barkever/p/default/v1/data/query/notes/note Bearer fixture-session'

const NO_WORKSPACE = 'ada@example.invalid doesn’t have access to the Barkever workspace on barkpark.invalid. Ask whoever runs it to invite ada@example.invalid, then sign in again.'
const lost = (error: Error) => () => Promise.reject(error)
const says = (status: number) => async () => new Response(null, {status})
const unopened: [string, () => Promise<Response>, {message: string; retry?: true}][] = [
  ...[403, 404].map((n) => [String(n), says(n), {message: NO_WORKSPACE}] as [string, () => Promise<Response>, {message: string}]),
  ...[429, 500, 502, 503].map((n) => [String(n), says(n), {retry: true, message: `Barkpark could not open your notes right now (${n}). Try again in a moment.`}] as [string, () => Promise<Response>, {message: string; retry: true}]),
  ...[302, 400, 401, 408, 409, 422].map((n) => [String(n), says(n), {message: `Barkpark could not open your notes (${n}).`}] as [string, () => Promise<Response>, {message: string}]),
  ['a lost connection', lost(new TypeError('fetch failed')), {retry: true, message: 'Barkpark didn’t answer. Check your connection and try again.'}],
  ['a timeout', lost(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), {retry: true, message: 'Barkpark didn’t answer. Check your connection and try again.'}],
]
for (const [name, workspace, expected] of unopened) {
  test(`email sign-in whose workspace check ends in ${name} sets no cookie and ends the Barkpark session`, async (t) => {
    const answer = barkpark(t)
    answer(async () => Response.json({token: 'fixture-session', user: {email: 'ada@example.invalid'}}))
    answer.opens(workspace)
    const {result, cookies} = await signingIn()
    assert.deepEqual(result, {ok: false, mfa: false, ...expected})
    assert.deepEqual(cookies, [])
    assert.deepEqual(answer.calls, ['POST /v1/auth/login', PROBE, 'DELETE /v1/auth/logout Bearer fixture-session'])
  })
}

for (const status of [200, 204]) {
  test(`email sign-in whose workspace check answers ${status} keeps the session`, async (t) => {
    const answer = barkpark(t)
    answer(async () => Response.json({token: 'fixture-session', user: {email: 'ada@example.invalid'}}))
    answer.opens(says(status))
    const {result, cookies} = await signingIn()
    assert.deepEqual(result, {ok: true})
    assert.equal(cookies.filter((c) => c.startsWith(`${COOKIE}=`)).length, 1)
    assert.deepEqual(answer.calls, ['POST /v1/auth/login', PROBE])
  })
}

test('when Barkpark cannot be reached or times out, sign-in answers with words and a retry, not a thrown error', async (t) => {
  const answer = barkpark(t)
  for (const error of [new TypeError('fetch failed'), new DOMException('The operation was aborted due to timeout', 'TimeoutError')]) {
    answer(() => Promise.reject(error))
    assert.deepEqual(await signIn(details), {ok: false, mfa: false, retry: true, message: 'Barkpark didn’t answer. Check your connection and try again.'})
  }
})

test('a busy or failing Barkpark is a retry; other refusals are not', async (t) => {
  const answer = barkpark(t)
  for (const status of [500, 502, 503, 429]) {
    answer(async () => new Response(null, {status}))
    const got = await signIn(details)
    assert.equal(got.ok, false)
    assert.ok(!got.ok && got.retry === true && got.message.includes(String(status)), String(status))
  }
  answer(async () => Response.json({error: {code: 'invalid_credentials'}}, {status: 401}))
  assert.deepEqual(await signIn(details), {ok: false, mfa: false, message: 'That email and password don’t match.'})
  answer(async () => new Response(null, {status: 403}))
  assert.deepEqual(await signIn(details), {ok: false, mfa: false, message: 'Barkpark could not sign you in (403).'})
})

test('a bad Barkpark address is still a thrown configuration error, never “didn’t answer”', async (t) => {
  barkpark(t)
  for (const url of ['https://barkpark.invalid/v1/tasks?path=', 'not a url']) {
    process.env.BARKPARK_URL = url
    await assert.rejects(signIn(details), /server origin/)
  }
})
