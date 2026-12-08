import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {registerHooks} from 'node:module'
import type {AddressInfo} from 'node:net'
import {test} from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {canvasAsset} = await import('./canvas.ts')
hooks.deregister()

test('the versioned canvas asset proxy rejects an upstream redirect to sign-in HTML', async (t) => {
  const asset = 'v/release/editor.js'
  const path = `/assets/${asset}`
  const calls: (string | undefined)[] = []
  const server = createServer((req, res) => {
    calls.push(req.url)
    if (req.url === path) res.writeHead(302, {location: '/sign-in'}).end()
    else if (req.url === '/sign-in') res.writeHead(200, {'content-type': 'text/html'}).end('<html>Sign in</html>')
    else res.writeHead(404).end()
  }).listen(0, '127.0.0.1')
  t.after(() => { server.close() })
  await once(server, 'listening')

  const env = process.env
  process.env = {BARKPARK_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`}
  t.after(() => { process.env = env })

  const response = await canvasAsset(asset)
  assert.equal(response.status, 502)
  assert.doesNotMatch(await response.text(), /<html>/)
  assert.deepEqual(calls, [path])
})
