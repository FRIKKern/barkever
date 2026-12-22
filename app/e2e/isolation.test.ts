import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {test, type TestContext} from 'node:test'
import {e2eAppEnv, e2eValue} from './environment.ts'
import {bp, listDatasets} from './backend.ts'
import setupJ10 from './j10/setup.ts'
import {appServer} from './run.ts'
import {barkparkConfig} from '../src/server/config.ts'

const origin = 'http://127.0.0.1:8123'
const dataset = 'e2e-20261207000000-111'
const secret = 's'.repeat(32)

test('the web E2E server starts in the isolated workspace with no shared token', (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: origin, BARKPARK_TOKEN: 'owner-fixture', BARKEVER_SHARED_TOKEN: '1'}
  t.after(() => { process.env = prior })
  assert.deepEqual(appServer(dataset, 3000, secret).env, {
    BARKEVER_E2E: '1',
    BARKPARK_URL: origin,
    BARKPARK_WORKSPACE: 'barkever-test',
    BARKPARK_PROJECT: 'default',
    BARKPARK_DATASET: dataset,
    BARKPARK_TOKEN: '',
    BARKEVER_SHARED_TOKEN: '',
    BARKEVER_SESSION_SECRET: secret,
  })
})

test('the web E2E server rejects production and an inherited non-test workspace', (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: origin}
  t.after(() => { process.env = prior })
  assert.throws(() => appServer('production', 3000, secret), /test dataset/)
  process.env.BARKPARK_WORKSPACE = 'barkever'
  assert.throws(() => appServer(dataset, 3000, secret), /barkever-test/)
})

test('the app runtime rejects production only in E2E mode', () => {
  const production = {BARKPARK_URL: origin, BARKPARK_WORKSPACE: 'barkever', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'production'}
  assert.equal(barkparkConfig(production).dataset, 'production')
  assert.throws(() => barkparkConfig({...production, BARKEVER_E2E: '1'}), /barkever-test/)
  assert.throws(() => barkparkConfig({...production, BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'barkever-test'}), /test dataset/)
})

test('the E2E app validates inherited selectors and probe dataset names', (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: origin, BARKPARK_PROJECT: 'default', BARKPARK_WORKSPACE: 'barkever-test'}
  t.after(() => { process.env = prior })
  for (const name of ['production', 'Production', 'fixtures', 'e2e-1/../production', '%70roduction', '']) {
    assert.throws(() => appServer(name, 3000, secret), /test dataset/)
  }
  for (const name of [dataset, 'j10-20261207000000-111', 'probe-p3g-5k-20261029', 'probe-history-20261029']) {
    assert.equal(appServer(name, 3000, secret).env.BARKPARK_DATASET, name)
  }
  process.env.BARKPARK_DATASET = 'production'
  assert.throws(() => appServer(dataset, 3000, secret), /test dataset/)
  delete process.env.BARKPARK_DATASET
  process.env.BARKPARK_PROJECT = 'other'
  assert.throws(() => appServer(dataset, 3000, secret), /barkever-test\/default/)
  process.env.BARKPARK_PROJECT = ''
  assert.throws(() => appServer(dataset, 3000, secret), /barkever-test\/default/)
  process.env.BARKPARK_PROJECT = 'default'
  process.env.BARKPARK_WORKSPACE = ''
  assert.throws(() => appServer(dataset, 3000, secret), /barkever-test\/default/)
  process.env.BARKPARK_WORKSPACE = 'barkever-test'
  assert.equal(e2eAppEnv(dataset, {BARKPARK_URL: 'http://127.0.0.1:8124'}).BARKPARK_URL, 'http://127.0.0.1:8124')
  for (const invalid of ['', 'file:///tmp', 'ftp://barkpark.invalid', 'https://barkpark.invalid/other', 'https://barkpark.invalid/?query']) {
    process.env.BARKPARK_URL = invalid
    assert.throws(() => appServer(dataset, 3000, secret), /server origin/)
  }
})

test('an explicit setting takes precedence over a synthetic dotenv file, even when empty', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'barkever-e2e-env-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const key = 'BARKEVER_E2E_ISOLATION_CANARY'
  const prior = process.env
  process.env = {}
  t.after(() => { process.env = prior })
  writeFileSync(join(dir, '.env.local'), `${key}=dotenv-fixture
`)
  assert.equal(e2eValue(key, {}, dir), 'dotenv-fixture')
  assert.equal(e2eValue(key, {[key]: 'explicit-fixture'}, dir), 'explicit-fixture')
  assert.equal(e2eValue(key, {[key]: ''}, dir), '')
})

type Call = {method?: string; url?: string; authorization?: string}

async function fakeBarkpark(t: TestContext, refusal: number) {
  const calls: Call[] = []
  const server = createServer((req, res) => {
    const {method, url, headers: {authorization}} = req
    calls.push({method, url, authorization})
    req.resume()
    if (method === 'HEAD') {
      res.writeHead(refusal, {location: '/unexpected-redirect'}).end()
      return
    }
    res.writeHead(url?.includes('/publish-review/') ? 404 : 200).end(JSON.stringify({results: Array(100).fill({document: {_rev: 'r1'}})}))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const {port} = server.address() as AddressInfo
  const prior = process.env
  process.env = {BARKPARK_URL: `http://127.0.0.1:${port}`, BARKEVER_E2E_BARKPARK_TOKEN: 'fixture-credential', BARKPARK_TOKEN: 'owner-credential', J10_DATASET: 'j10-20261207000000-111'}
  t.after(() => { process.env = prior })
  return calls
}

const productionPath = '/w/barkever/p/default/v1/data/query/production/note'
const testPath = '/w/barkever-test/p/default'
const requestPath = ({url}: Call) => url?.split('?')[0]

test('J10 requires a header-only production refusal before seeding the test project', async (t) => {
  const calls = await fakeBarkpark(t, 403)
  await setupJ10()
  const {url, method} = calls[0]!
  assert.equal(method, 'HEAD')
  assert.equal(new URL(url!, origin).searchParams.get('filter[_id][in]'), 'barkever-e2e-isolation-check')
  assert.deepEqual(calls.map(requestPath), [
    productionPath,
    `${testPath}/v1/schemas/${process.env.J10_DATASET}`,
    `${testPath}/v1/schemas/${process.env.J10_DATASET}`,
    `${testPath}/v1/data/mutate/${process.env.J10_DATASET}`,
    `${testPath}/v1/data/publish-review/${process.env.J10_DATASET}`,
    `${testPath}/v1/data/mutate/${process.env.J10_DATASET}`,
  ])
  assert.deepEqual(new Set(calls.map((call) => call.authorization)), new Set(['Bearer fixture-credential']))
})

test('J10 seeds after a production refusal as 403 or as 404, which is how Barkpark answers a non-member', async (t) => {
  for (const status of [403, 404]) {
    await t.test(String(status), async (child) => {
      const calls = await fakeBarkpark(child, status)
      await setupJ10()
      assert.equal(calls.length, 6)
      assert.equal(requestPath(calls[0]!), productionPath)
    })
  }
})

test('J10 refuses to seed after a production success, redirect, invalid token or server error', async (t) => {
  for (const status of [200, 204, 301, 302, 400, 401, 500, 503]) {
    await t.test(String(status), async (child) => {
      const calls = await fakeBarkpark(child, status)
      await assert.rejects(setupJ10(), new RegExp(`received ${status}`))
      assert.deepEqual(calls.map(requestPath), [productionPath])
    })
  }
})

test('a publish review is refused for an ordinary dataset before any request, and allowed for a test dataset', async (t) => {
  const calls = await fakeBarkpark(t, 403)
  const init = {method: 'POST', body: '{}'}
  for (const ordinary of ['production', 'fixtures', '%70roduction', `${dataset}/../production`]) {
    assert.throws(() => bp(`/v1/data/publish-review/${ordinary}`, init), /test dataset/)
  }
  assert.deepEqual(calls, [])
  await (await bp(`/v1/data/publish-review/${dataset}`, init)).body?.cancel()
  assert.deepEqual(calls.map(requestPath), [`${testPath}/v1/data/publish-review/${dataset}`])
})

test('fixture reads, prefs and cleanup require a test dataset and use only the test workspace', async (t) => {
  const calls = await fakeBarkpark(t, 403)
  assert.throws(() => bp(`/v1/data/query/${dataset}/note`, {}, ''), /require a token/)
  assert.throws(() => bp('/v1/data/query/production/note'), /test dataset/)
  assert.throws(() => bp('/v1/schemas/%70roduction'), /test dataset/)
  assert.throws(() => bp('/v1/datasets/production', {method: 'DELETE'}), /test dataset/)
  assert.throws(() => bp('/v1/data/query/e2e-1/../production/note'), /test dataset/)
  assert.throws(() => bp(`/w/barkever/p/default/v1/data/query/${dataset}/note`), /test dataset/)
  process.env.BARKPARK_WORKSPACE = 'barkever'
  assert.throws(() => listDatasets(), /barkever-test/)
  delete process.env.BARKPARK_WORKSPACE
  process.env.BARKEVER_E2E_BARKPARK_TOKEN = ''
  assert.throws(() => bp(`/v1/data/query/${dataset}/note`), /BARKEVER_E2E_BARKPARK_TOKEN/)
  assert.deepEqual(calls, [])
  process.env.BARKEVER_E2E_BARKPARK_TOKEN = 'fixture-credential'
  await (await bp(`/v1/prefs/${dataset}/barkever.shortcuts`, {}, 'session-credential')).body?.cancel()
  await (await bp(`/v1/datasets/${dataset}`, {method: 'DELETE'})).body?.cancel()
  const oldProbe = 'probe-p3h-20261029120000'
  await (await bp(`/v1/datasets/${oldProbe}`, {method: 'DELETE'})).body?.cancel()
  await (await listDatasets()).body?.cancel()
  assert.deepEqual(calls, [
    {method: 'GET', url: `${testPath}/v1/prefs/${dataset}/barkever.shortcuts`, authorization: 'Bearer session-credential'},
    {method: 'DELETE', url: `${testPath}/v1/datasets/${dataset}`, authorization: 'Bearer fixture-credential'},
    {method: 'DELETE', url: `${testPath}/v1/datasets/${oldProbe}`, authorization: 'Bearer fixture-credential'},
    {method: 'GET', url: '/api/workspaces/barkever-test/projects/default/datasets', authorization: 'Bearer fixture-credential'},
  ])
})
