import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && context.parentURL?.endsWith('/server/barkpark.ts')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false', shortCircuit: true}
    }
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {readPrefs, pushRecent, setShortcut} = await import('./prefs.ts')
hooks.deregister()

function backend(t: TestContext, reply: (url: string, method: string) => Response) {
  const env = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid'}
  t.after(() => { process.env = env })
  return t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => reply(url, init.method ?? 'GET')).mock
}

test('a missing preference and a legacy versioned list still read normally', async (t) => {
  backend(t, (url) => Response.json({value: url.endsWith('shortcuts') ? {v: 1, ids: ['n1']} : null}))
  assert.deepEqual(await readPrefs(), {shortcuts: ['n1'], recents: []})
})

test('an incomplete success keeps a preference write retryable', async (t) => {
  for (const value of [undefined, null, {}, {ids: [1]}]) {
    await t.test(JSON.stringify({value}), async (t) => {
      const calls = backend(t, () => Response.json({value}))
      await assert.rejects(setShortcut('n1', true), /Barkpark/)
      await assert.rejects(pushRecent('n1'), /Barkpark/)
      assert.equal(calls.callCount(), 2)
    })
  }
})

test('a refused star drops only after reading usable shortcuts', async (t) => {
  let value: unknown = {ids: ['n2']}
  const calls = backend(t, (_url, method) => method === 'PATCH' ? new Response(null, {status: 422}) : Response.json({value}))
  assert.deepEqual(await setShortcut('n1', true), {shortcuts: ['n2'], refused: 422})
  value = {ids: 'unavailable'}
  await assert.rejects(setShortcut('n1', true), /Barkpark/)
  assert.deepEqual(calls.calls.map(({arguments: [, init]}) => init?.method), ['PATCH', 'GET', 'PATCH', 'GET'])
})

test('a successful empty list acknowledges removal and a temporary error stays pending', async (t) => {
  let status = 200
  const calls = backend(t, () => Response.json({value: {ids: []}}, {status}))
  assert.deepEqual(await setShortcut('n1', false), {shortcuts: []})
  status = 503
  await assert.rejects(setShortcut('n1', true), /503/)
  assert.deepEqual(calls.calls.map(({arguments: [, init]}) => init?.method), ['PATCH', 'PATCH'])
})
