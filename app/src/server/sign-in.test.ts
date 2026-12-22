import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    const loaded = next(url, context)
    return url.endsWith('/server/session.ts') ? {...loaded, source: String(loaded.source).replaceAll('import.meta.env.DEV', 'false')} : loaded
  },
})
const {signIn} = await import('./session.ts')
hooks.deregister()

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

test('an email account without access to the Barkever workspace stays signed out, is told whom to ask, and its session is ended', async (t) => {
  for (const status of [403, 404]) {
    await t.test(String(status), async (t) => {
      const answer = barkpark(t)
      answer(async () => Response.json({token: 'fixture-session', user: {email: 'ada@example.invalid'}}))
      answer.opens(async () => new Response(null, {status}))
      assert.deepEqual(await signIn(details), {
        ok: false,
        mfa: false,
        message: 'ada@example.invalid doesn’t have access to the Barkever workspace on barkpark.invalid. Ask whoever runs it to invite ada@example.invalid, then sign in again.',
      })
      assert.deepEqual(answer.calls, ['POST /v1/auth/login', PROBE, 'DELETE /v1/auth/logout Bearer fixture-session'])
    })
  }
})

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
