import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {test, type TestContext} from 'node:test'
import {fileURLToPath} from 'node:url'

const GUARD = fileURLToPath(new URL('production-guard.ts', import.meta.url))
const MODEL_GUARD = fileURLToPath(new URL('../../mac/src/ai/model-test-network.cjs', import.meta.url))
const PASSWORD = 'password-fixture'
const SESSION = 'session-fixture'

type Call = {method?: string; path?: string; authorization?: string}

async function guard(t: TestContext, refusals: {fixture: number; session: number; listing?: number}) {
  const calls: Call[] = []
  const server = createServer((req, res) => {
    const {method, url, headers: {authorization}} = req
    const path = url?.split('?')[0]
    calls.push({method, path, authorization})
    req.resume()
    if (path === '/v1/auth/login') return void res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({token: SESSION}))
    if (path === '/v1/auth/logout') return void res.writeHead(204).end()
    if (path === LISTING) return void res.writeHead(refusals.listing ?? 200, {'content-type': 'application/json'}).end('{"datasets":[]}')
    res.writeHead(authorization === `Bearer ${SESSION}` ? refusals.session : refusals.fixture).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const {port} = server.address() as AddressInfo
  const env = {PATH: process.env.PATH, GITHUB_ACTIONS: 'true', BARKPARK_URL: `http://127.0.0.1:${port}`, BARKEVER_E2E_EMAIL: 'e2e@example.invalid', BARKEVER_E2E_PASSWORD: PASSWORD, BARKEVER_E2E_BARKPARK_TOKEN: 'fixture-credential'}
  const run = await new Promise<{status: number; stdout: string; stderr: string}>((done) => {
    execFile(process.execPath, ['--require', MODEL_GUARD, '--experimental-strip-types', '--no-warnings', GUARD], {encoding: 'utf8', env}, (error, stdout, stderr) =>
      done({status: error ? Number(error.code) : 0, stdout, stderr}))
  })
  return {calls, status: run.status, out: `${run.stdout}${run.stderr}`}
}

const production = '/w/barkever/p/default/v1/data/query/production/note'
const LISTING = '/api/workspaces/barkever-test/projects/default/datasets'

test('the CI guard passes when both credentials are refused production, masks the session and signs it out', async (t) => {
  for (const [fixture, session] of [[403, 403], [404, 404], [403, 404]] as const) {
    await t.test(`${fixture} ${session}`, async (child) => {
      const {calls, status, out} = await guard(child, {fixture, session})
      assert.equal(status, 0, out)
      assert.deepEqual(calls, [
        {method: 'HEAD', path: production, authorization: 'Bearer fixture-credential'},
        {method: 'GET', path: LISTING, authorization: 'Bearer fixture-credential'},
        {method: 'POST', path: '/v1/auth/login', authorization: undefined},
        {method: 'HEAD', path: production, authorization: `Bearer ${SESSION}`},
        {method: 'DELETE', path: '/v1/auth/logout', authorization: `Bearer ${SESSION}`},
      ])
      assert.equal(out.split(SESSION).length, 2, out)
      assert.match(out, new RegExp(`^::add-mask::${SESSION}$`, 'm'))
      assert.doesNotMatch(out, new RegExp(PASSWORD))
    })
  }
})

test('the CI guard fails before any sign-in when the token cannot read barkever-test, so a server that 404s everything does not pass', async (t) => {
  for (const listing of [401, 403, 404, 500]) {
    await t.test(String(listing), async (child) => {
      const run = await guard(child, {fixture: 404, session: 404, listing})
      assert.equal(run.status, 1, run.out)
      assert.match(run.out, new RegExp(`read barkever-test/default \\(received ${listing}\\)`))
      assert.deepEqual(run.calls.map((c) => c.path), [production, LISTING])
    })
  }
})

test('the CI guard fails when either credential reaches production or gets any answer but 403 or 404', async (t) => {
  for (const status of [200, 204, 302, 401, 500]) {
    await t.test(`fixture ${status}`, async (child) => {
      const run = await guard(child, {fixture: status, session: 403})
      assert.equal(run.status, 1, run.out)
      assert.match(run.out, new RegExp(`received ${status}`))
      assert.deepEqual(run.calls.map((c) => c.path), [production])
    })
    await t.test(`session ${status}`, async (child) => {
      const run = await guard(child, {fixture: 403, session: status})
      assert.equal(run.status, 1, run.out)
      assert.match(run.out, new RegExp(`received ${status}`))
      assert.deepEqual(run.calls.map((c) => c.path), [production, LISTING, '/v1/auth/login', production, '/v1/auth/logout'])
      assert.doesNotMatch(run.out, new RegExp(PASSWORD))
    })
  }
})
