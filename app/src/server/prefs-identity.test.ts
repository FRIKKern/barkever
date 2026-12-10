import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {seal} from './seal.ts'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
})
const {readPrefs, pushRecent, setShortcut} = await import('./prefs.ts')
const {COOKIE} = await import('./session.ts')
hooks.deregister()

const SECRET = 's'.repeat(32)
const SESSION = 'signed-in-session-token'
const OTHERS = ['fixture-token-of-the-e2e-harness', 'env-token-of-the-server']

function signedInServer(t: TestContext) {
  const prior = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid', BARKEVER_SESSION_SECRET: SECRET, BARKEVER_E2E_BARKPARK_TOKEN: OTHERS[0], BARKPARK_TOKEN: OTHERS[1], BARKEVER_SHARED_TOKEN: '1'}
  t.after(() => { process.env = prior })
  return t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /\/v1\/prefs\//)
    return Response.json({value: {v: 1, ids: init.method === 'GET' ? [] : ['n1']}})
  }).mock
}

const asRequest = (run: () => Promise<unknown>, cookie?: string) =>
  requestHandler(async () => Response.json(await run()))(new Request('https://barkever.invalid', {headers: cookie ? {cookie} : {}}), undefined)

const signedIn = `${COOKIE}=${seal({email: 'e2e@example.invalid', token: SESSION, exp: 4_000_000_000}, SECRET)}`

test('prefs read and write with the signed-in session token, never the fixture or env token', async (t) => {
  const calls = signedInServer(t)
  for (const run of [readPrefs, () => setShortcut('n1', true), () => setShortcut('n1', false), () => pushRecent('n1')]) assert.equal((await asRequest(run, signedIn)).status, 200)
  const sent = calls.calls.map(({arguments: [, init]}) => [init?.method ?? 'GET', new Headers(init?.headers).get('authorization')])
  assert.deepEqual(sent, [['GET', `Bearer ${SESSION}`], ['GET', `Bearer ${SESSION}`], ['PATCH', `Bearer ${SESSION}`], ['PATCH', `Bearer ${SESSION}`], ['PATCH', `Bearer ${SESSION}`]])
})

test('with no session, prefs send nothing rather than fall back to the fixture or env token', async (t) => {
  const calls = signedInServer(t)
  for (const run of [readPrefs, () => setShortcut('n1', true), () => pushRecent('n1')]) assert.notEqual((await asRequest(run)).status, 200)
  assert.equal(calls.callCount(), 0)
})
