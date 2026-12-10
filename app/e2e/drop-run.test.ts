import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {test, type TestContext} from 'node:test'
import {fileURLToPath} from 'node:url'

const DROP = fileURLToPath(new URL('drop-run.ts', import.meta.url))
const MODEL_GUARD = fileURLToPath(new URL('../../mac/src/ai/model-test-network.cjs', import.meta.url))
const RUN = 'e2e-20261210021700-1234567890101'

async function dropRun(t: TestContext, dataset: string | undefined, deleted: number, reset = '') {
  const calls: string[] = []
  const server = createServer((req, res) => {
    calls.push(`${req.method} ${req.url?.split('?')[0]} ${req.headers.authorization}`)
    req.resume()
    if (req.method === 'HEAD') return void res.writeHead(404).end()
    if (reset && req.url?.endsWith(`/${reset}`)) return void req.socket.destroy()
    res.writeHead(deleted, {'content-type': 'application/json'}).end(JSON.stringify({documents: 3}))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const {port} = server.address() as AddressInfo
  const env = {PATH: process.env.PATH, BARKPARK_URL: `http://127.0.0.1:${port}`, BARKEVER_E2E_BARKPARK_TOKEN: 'fixture-credential', ...(dataset && {E2E_DATASET: dataset})}
  const {status, out} = await new Promise<{status: number; out: string}>((done) => {
    execFile(process.execPath, ['--require', MODEL_GUARD, '--experimental-strip-types', '--no-warnings', DROP], {env}, (error, stdout, stderr) => done({status: error ? Number(error.code) : 0, out: `${stdout}${stderr}`}))
  })
  return {calls, status, out}
}

test('the CI teardown checks the token, then deletes this run and its organize probe in barkever-test', async (t) => {
  const {calls, status} = await dropRun(t, RUN, 200)
  assert.equal(status, 0)
  assert.deepEqual(calls, [
    'HEAD /w/barkever/p/default/v1/data/query/production/note Bearer fixture-credential',
    `DELETE /w/barkever-test/p/default/v1/datasets/${RUN} Bearer fixture-credential`,
    `DELETE /w/barkever-test/p/default/v1/datasets/${RUN.replace('e2e-', 'probe-p3g-')} Bearer fixture-credential`,
  ])
})

test('a connection reset on the run dataset still deletes the twin, and the step fails naming the run', async (t) => {
  const twin = RUN.replace('e2e-', 'probe-p3g-')
  const {calls, status, out} = await dropRun(t, RUN, 200, RUN)
  assert.equal(status, 1, out)
  assert.deepEqual(calls.slice(1).map((c) => c.split(' ')[1]!.split('/').pop()), [RUN, twin])
  assert.match(out, new RegExp(`^dropped ${twin} \\(3 documents\\)$`, 'm'))
  assert.match(out, new RegExp(`^not deleted: ${RUN}$`, 'm'))
})

test('the CI teardown tries every dataset and fails when one stays', async (t) => {
  const {calls, status} = await dropRun(t, RUN, 500)
  assert.equal(status, 1)
  assert.equal(calls.filter((c) => c.startsWith('DELETE')).length, 2)
})

test('the CI teardown deletes nothing without a named run dataset', async (t) => {
  for (const dataset of [undefined, 'production', 'e2e-latest']) {
    await t.test(String(dataset), async (child) => {
      const {calls, status} = await dropRun(child, dataset, 200)
      assert.equal(status, 1)
      assert.deepEqual(calls, [])
    })
  }
})
