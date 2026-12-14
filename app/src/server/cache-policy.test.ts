import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {registerHooks} from 'node:module'
import type {AddressInfo} from 'node:net'
import {test} from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.\.?\/[\w./-]+$/.test(specifier) && !/\.\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {ERROR_POLICY, PERSONAL_POLICY, refusal, withCachePolicy, withPolicy} = await import('./cache-policy.ts')
const {canvasAsset} = await import('./canvas.ts')
const ROUTES = new URL('../routes/', import.meta.url)
const routeFiles = (await readdir(ROUTES, {recursive: true})).filter((f) => /\.tsx?$/.test(f)).sort()
const routes = await Promise.all(routeFiles.filter((f) => f.endsWith('.ts')).map(async (file) => ({file, route: (await import(new URL(file, ROUTES).href)).Route})))
hooks.deregister()

type Handler = (ctx: {request: Request; params: Record<string, string>}) => Promise<Response> | Response
const noStore = (r: Response) => /(^|,)\s*no-store\s*(,|$)/i.test(r.headers.get('cache-control') ?? '')
const ERRORS = [400, 401, 403, 404, 405, 406, 409, 412, 413, 415, 422, 429, 500, 502, 503, 504]

test('every refusal and error is no-store, whatever its handler set', () => {
  for (const status of ERRORS) {
    for (const set of [undefined, 'no-cache', 'max-age=60', 'public, max-age=31536000, immutable']) {
      const out = withPolicy(new Response('x', {status, headers: set ? {'cache-control': set} : {}}))
      assert.equal(out.status, status)
      assert.equal(out.headers.get('cache-control'), ERROR_POLICY, `${status} with ${set ?? 'no policy'}`)
    }
    const listen = withPolicy(new Response('x', {status, headers: {'cache-control': 'no-store, no-transform'}}))
    assert.equal(listen.headers.get('cache-control'), 'no-store, no-transform')
    const refused = refusal('no', status)
    assert.equal(refused.status, status)
    assert.equal(refused.headers.get('cache-control'), ERROR_POLICY)
  }
})

test('a response without a policy is private, no-store; a chosen policy on success stays', () => {
  for (const status of [200, 201, 204, 303, 307]) {
    const body = status === 204 ? null : 'x'
    assert.equal(withPolicy(new Response(body, {status})).headers.get('cache-control'), PERSONAL_POLICY)
  }
  for (const set of ['no-cache', 'public, max-age=31536000, immutable', 'private, no-store', 'no-store, no-transform']) {
    assert.equal(withPolicy(new Response('x', {headers: {'cache-control': set}})).headers.get('cache-control'), set)
  }
  const redirect = withPolicy(Response.redirect('https://barkever.test/sign-in', 307))
  assert.equal(redirect.status, 307)
  assert.equal(redirect.headers.get('location'), 'https://barkever.test/sign-in')
  assert.equal(redirect.headers.get('cache-control'), PERSONAL_POLICY)
})

test('a server that throws answers 500 no-store; every other status passes unchanged', async (t) => {
  t.mock.method(console, 'error', () => {})
  const thrown = await withCachePolicy(() => { throw new Error('boom') })(new Request('https://barkever.test/editor-files'))
  assert.equal(thrown.status, 500)
  assert.equal(thrown.headers.get('cache-control'), ERROR_POLICY)
  const rejected = await withCachePolicy(async () => Promise.reject(new Error('boom')))(new Request('https://barkever.test/_serverFn/x'))
  assert.equal(rejected.status, 500)
  assert.ok(noStore(rejected))
  for (const status of [...ERRORS, 200, 303]) {
    const out = await withCachePolicy(() => new Response(null, {status}))(new Request('https://barkever.test/'))
    assert.equal(out.status, status)
    assert.ok(noStore(out))
  }
})

test('the server entry Vite builds passes every response through the cache policy', async () => {
  // TanStack Start builds src/server.ts as dist/server/server.js, which the web server and the Mac app load.
  const config = await readFile(new URL('../../vite.config.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(config, /server: \{entry:/, 'a custom entry name changes dist/server/server.js, which the Mac app loads')
  const entry = await readFile(new URL('../server.ts', import.meta.url), 'utf8')
  assert.match(entry, /export default \{fetch: withCachePolicy\(createStartHandler\(defaultStreamHandler\)\)\}/)
})

test('every server route answers its refusals and errors no-store, before and after the server entry', async (t) => {
  t.mock.method(console, 'error', () => {})
  const tsx = routeFiles.filter((f) => f.endsWith('.tsx'))
  for (const file of tsx) assert.doesNotMatch(await readFile(new URL(file, ROUTES), 'utf8'), /\bserver:/, `${file}: move server handlers to a .ts route so this sweep reaches them`)

  let mode: number | 'canvas' = 404
  const upstream = createServer((req, res) => {
    if (mode !== 'canvas') return res.writeHead(mode, mode === 302 ? {location: '/sign-in'} : {}).end('upstream')
    if (req.url === '/v1/embed/canvas') return res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({script: '/assets/v/h1/e.js', styles: []}))
    res.writeHead(200, {'content-type': 'text/javascript'}).end('ok')
  }).listen(0, '127.0.0.1')
  t.after(() => { upstream.close() })
  await once(upstream, 'listening')
  const env = process.env
  t.after(() => { process.env = env })
  process.env = {BARKPARK_URL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`}

  const handlers = routes.flatMap(({file, route}) =>
    Object.entries((route?.options?.server?.handlers ?? {}) as Record<string, Handler>).map(([method, handler]) => ({name: `${method} ${file}`, method, handler})))
  assert.ok(handlers.length >= 5, `found ${handlers.map((h) => h.name).join(', ')}`)

  let errors = 0
  for (const upstreamMode of [404, 401, 500, 503, 302, 'canvas'] as const) {
    mode = upstreamMode
    for (const {name, method, handler} of handlers) {
      for (const splat of ['v/h1/e.js', 'e.js', '../secret', '']) {
        const request = new Request(`https://barkever.test/x?since=1`, {method})
        const ctx = {request, params: {_splat: splat}}
        const label = `${name} (${splat || 'no splat'}, upstream ${upstreamMode})`
        let raw: Response | undefined
        try {
          raw = await handler(ctx)
        } catch {}
        if (raw && raw.status >= 400) {
          errors++
          assert.ok(noStore(raw), `${label}: ${raw.status} without no-store`)
        }
        await raw?.body?.cancel()
        const served = await withCachePolicy(() => handler(ctx))(request)
        if (served.status >= 400) assert.ok(noStore(served), `${label}: served ${served.status} without no-store`)
        assert.ok(served.headers.get('cache-control'), `${label}: served without a cache policy`)
        await served.body?.cancel()
      }
    }
  }
  assert.ok(errors > 0, 'the sweep reached no route refusal')
})

test('only content-addressed editor files are immutable', async (t) => {
  let status = 200
  const upstream = createServer((_req, res) => res.writeHead(status, {'content-type': 'text/css'}).end('x')).listen(0, '127.0.0.1')
  t.after(() => { upstream.close() })
  await once(upstream, 'listening')
  const env = process.env
  t.after(() => { process.env = env })
  process.env = {BARKPARK_URL: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`}

  assert.equal((await canvasAsset('v/JRTIFVJGIy99RHAY/bp-paper-editor.css')).headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assert.equal((await canvasAsset('bp-paper-editor.css')).headers.get('cache-control'), 'no-cache')
  for (status of [404, 500]) {
    const failed = await canvasAsset('v/JRTIFVJGIy99RHAY/bp-paper-editor.css')
    assert.equal(failed.status, status)
    assert.equal(failed.headers.get('cache-control'), ERROR_POLICY)
  }
})
