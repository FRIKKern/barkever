import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const script = fileURLToPath(new URL('../../../scripts/seed-fixtures.mjs', import.meta.url))

test('the fixture seed writes only to Barkever and refuses production, scope escapes and redirects', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'barkever-fixture-seed-'))
  t.after(() => rmSync(folder, {recursive: true, force: true}))
  const config = join(folder, '.config', 'barkpark')
  mkdirSync(config, {recursive: true})

  const calls: (string | undefined)[] = []
  let redirect = true
  const server = createServer((req, res) => {
    calls.push(req.url)
    req.resume()
    if (req.url?.includes('/publish-review/')) res.writeHead(404).end()
    else if (redirect) res.writeHead(307, {location: '/w/guerrilla/p/default/v1/data/mutate/fixtures'}).end()
    else res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({results: Array(25).fill({document: {_rev: 'r1'}})}))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const configure = (server: string) => writeFileSync(join(config, 'config.json'), JSON.stringify({server, token: 'fixture-credential'}))
  const seed = (...args: string[]) => promisify(execFile)(process.execPath, [script, ...args], {env: {...process.env, HOME: folder}, timeout: 5000})

  configure(origin)
  await assert.rejects(seed('production'), /refusing to seed production/)
  await assert.rejects(seed('fixtures/../../guerrilla'), /BARKPARK_DATASET/)
  configure(`${origin}/w/guerrilla?path=`)
  await assert.rejects(seed('fixtures'), /server origin/)
  assert.deepEqual(calls, [])

  configure(origin)
  await assert.rejects(seed('fixtures'), /fetch failed/)
  const schema = '/w/barkever/p/default/v1/schemas/fixtures'
  assert.deepEqual(calls.splice(0), [schema])
  redirect = false
  await seed()
  assert.deepEqual(calls.slice(0, 2), [schema, schema])
  assert.ok(calls.length > 2)
  const data = '/w/barkever/p/default/v1/data'
  assert.deepEqual([...new Set(calls.slice(2))], [`${data}/mutate/fixtures`, `${data}/publish-review/fixtures`])
})
