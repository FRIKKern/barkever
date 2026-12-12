import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {runInNewContext} from 'node:vm'

const origin = 'https://offline.example'
const cacheName = 'barkever-test'
const editor = '/editor-files'
const old = {script: '/editor-assets/v/old/editor.js', styles: ['/editor-assets/v/old/editor.css']}
const next = {script: '/editor-assets/v/next/editor.js', styles: ['/editor-assets/v/next/editor.css']}
const source = stripTypeScriptTypes(readFileSync(new URL('../src/worker/sw.ts', import.meta.url), 'utf8'))
const urlOf = (request: string | Request) => new URL(typeof request === 'string' ? request : request.url, origin)
const keyOf = (request: string | Request) => {
  const {pathname, search} = urlOf(request)
  return pathname + search
}
const redirected = (res: Response) => Object.defineProperty(res, 'redirected', {value: true})

function worker() {
  const routes = new Map<string, () => Response>()
  const entries = new Map<string, Response>()
  const requests: string[] = []
  const fetch = async (request: string | Request) => {
    const {pathname: path} = urlOf(request)
    requests.push(path)
    const route = routes.get(path)
    if (!route) throw new TypeError('network unavailable')
    const response = route()
    if (typeof request !== 'string' && request.redirect === 'error' && response.redirected) throw new TypeError('redirect disallowed')
    return response
  }
  const match = async (request: string | Request) => entries.get(keyOf(request))?.clone()
  const cache = {
    match,
    put: async (request: string | Request, response: Response) => {
      entries.set(keyOf(request), response.clone())
    },
    addAll: async (assets: (string | Request)[]) => {
      const keys = assets.map(keyOf)
      assert.equal(new Set(keys).size, keys.length)
      const responses = await Promise.all(assets.map(fetch))
      if (responses.some((response) => !response.ok)) throw new TypeError('precache failed')
      keys.forEach((key, index) => entries.set(key, responses[index]))
    },
  }
  type FetchEvent = {request: Request; respondWith(promise: Promise<Response>): void; waitUntil(promise: Promise<unknown>): void}
  const handlers = new Map<string, (event: FetchEvent) => void>()
  const caches = {
    open: async (name: string) => (assert.equal(name, cacheName), cache),
    match: (request: string | Request, options: CacheQueryOptions & {cacheName: string}) => (assert.equal(options.cacheName, cacheName), match(request)),
  }
  runInNewContext(source, {
    PRECACHE: {build: 'test', files: []}, Request, Response, URL,
    location: {origin}, fetch, caches,
    self: {},
    addEventListener: (type: string, handler: (event: FetchEvent) => void) => handlers.set(type, handler),
  })
  async function request(path: string, mode: RequestMode = 'cors') {
    const request = new Request(new URL(path, origin))
    Object.defineProperty(request, 'mode', {value: mode})
    const waits: Promise<unknown>[] = []
    let response: Promise<Response> | undefined
    handlers.get('fetch')!({request, respondWith: (promise) => { response = promise }, waitUntil: (promise) => waits.push(promise)})
    const result = await (response ?? fetch(request).catch(() => Response.error()))
    await Promise.all(waits)
    return result
  }
  return {routes, entries, requests, request, match, caches}
}

test('an editor update is cached only after its assets are ready, then serves them offline', async () => {
  const sw = worker()
  sw.entries.set(editor, Response.json(old))
  sw.entries.set(old.script, new Response('old script'))
  const update = {...next, styles: [...next.styles, ...next.styles]}
  sw.routes.set(editor, () => Response.json(update))
  sw.routes.set(next.script, () => new Response('next script'))
  sw.routes.set(next.styles[0], () => new Response('unavailable', {status: 503}))

  assert.deepEqual(await (await sw.request(editor)).json(), update)
  assert.deepEqual(await (await sw.match(editor))?.json(), old)
  assert.equal(await (await sw.request(old.script)).text(), 'old script')

  sw.routes.set(next.styles[0], () => new Response('next style'))
  await sw.request(editor)
  assert.deepEqual(await (await sw.match(editor))?.json(), update)
  sw.requests.length = 0
  await sw.request(editor)
  assert.deepEqual(sw.requests, [editor])
  sw.routes.clear()

  assert.deepEqual(await (await sw.request(editor)).json(), update)
  assert.equal(await (await sw.request(next.script)).text(), 'next script')
  assert.equal(await (await sw.request(next.styles[0])).text(), 'next style')
})

test('an invalid editor manifest leaves the offline manifest intact', async () => {
  const sw = worker()
  sw.entries.set(editor, Response.json(old))
  for (const value of [null, {script: next.script, styles: 1}, {script: '//elsewhere.example/editor.js', styles: []}, {script: '/editor-assets/v/../other.js', styles: []}]) {
    sw.routes.set(editor, () => Response.json(value))
    await sw.request(editor)
    assert.deepEqual(await (await sw.match(editor))?.json(), old)
  }
  assert.deepEqual(sw.requests, [editor, editor, editor, editor])
})

test('a redirecting editor asset leaves the previous manifest cached offline', async () => {
  const sw = worker()
  sw.entries.set(editor, Response.json(old))
  sw.entries.set(old.script, new Response('old script'))
  sw.routes.set(editor, () => Response.json(next))
  sw.routes.set(next.script, () => new Response('next script'))
  sw.routes.set(next.styles[0], () => redirected(new Response('<html>Sign in</html>', {headers: {'content-type': 'text/html'}})))

  assert.deepEqual(await (await sw.request(editor)).json(), next)
  sw.routes.clear()
  assert.deepEqual(await (await sw.request(editor)).json(), old)
  assert.deepEqual([...sw.entries.keys()], [editor, old.script])
})

test('editor requests use the cached manifest on a server error and keep other HTTP statuses', async () => {
  const sw = worker()
  assert.equal((await sw.request(editor)).type, 'error')
  sw.routes.set(editor, () => new Response('unavailable', {status: 503}))
  assert.equal((await sw.request(editor)).status, 503)
  sw.entries.set(editor, Response.json(old))
  for (const status of [500, 503]) {
    sw.routes.set(editor, () => new Response('unavailable', {status}))
    assert.deepEqual(await (await sw.request(`${editor}?retry=1`)).json(), old)
  }
  sw.routes.set(editor, () => new Response('not found', {status: 404}))
  assert.equal((await sw.request(editor)).status, 404)
})

test('a followed navigation redirect cannot overwrite the cached root shell', async () => {
  const sw = worker()
  sw.routes.set('/', () => new Response('app shell'))
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'app shell')
  sw.routes.set('/', () => Object.defineProperty(new Response('sign-in page'), 'redirected', {value: true}))
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'sign-in page')
  sw.routes.clear()
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'app shell')
})

test('a note URL reopens the last good shell during server outages and picks up the fresh shell on recovery', async () => {
  const sw = worker()
  const note = '/?n=offline-note'
  sw.routes.set('/', () => new Response('first shell'))
  assert.equal(await (await sw.request(note, 'navigate')).text(), 'first shell')

  for (const status of [500, 502, 503, 504]) {
    sw.routes.set('/', () => new Response('outage', {status}))
    const response = await sw.request(note, 'navigate')
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'first shell')
  }
  sw.routes.delete('/')
  assert.equal(await (await sw.request(note, 'navigate')).text(), 'first shell')

  sw.routes.set('/', () => new Response('fresh shell'))
  assert.equal(await (await sw.request(note, 'navigate')).text(), 'fresh shell')
  sw.routes.delete('/')
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'fresh shell')
})

test('4xx navigation errors reach the user even when the root shell is cached', async () => {
  const sw = worker()
  sw.entries.set('/', new Response('cached shell'))
  for (const status of [401, 403, 404, 499]) {
    sw.routes.set('/', () => new Response(`HTTP ${status}`, {status}))
    const response = await sw.request('/?n=offline-note', 'navigate')
    assert.equal(response.status, status)
    assert.equal(await response.text(), `HTTP ${status}`)
  }
})

test('a first visit receives the original outage response when no root shell is cached', async () => {
  const sw = worker()
  sw.routes.set('/', () => new Response('try again later', {status: 503, headers: {'retry-after': '60'}}))
  const response = await sw.request('/', 'navigate')
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('retry-after'), '60')
  assert.equal(await response.text(), 'try again later')
  assert.equal(sw.entries.size, 0)
  sw.routes.delete('/')
  assert.equal((await sw.request('/', 'navigate')).type, 'error')
})

test('a failed cache lookup leaves the server outage response available', async (t) => {
  const sw = worker()
  sw.routes.set('/', () => new Response('outage', {status: 503}))
  t.mock.method(sw.caches, 'match', async () => { throw new Error('cache unavailable') })
  assert.equal((await sw.request('/', 'navigate')).status, 503)
})

test('other navigations and non-navigation requests never receive the cached root shell', async () => {
  const sw = worker()
  sw.entries.set('/', new Response('cached shell'))
  for (const [path, mode] of [['/sign-in', 'navigate'], ['/missing', 'navigate'], ['/', 'cors']] as const) {
    sw.routes.set(path, () => new Response('outage', {status: 503}))
    assert.equal((await sw.request(path, mode)).status, 503)
    sw.routes.delete(path)
    assert.equal((await sw.request(path, mode)).type, 'error')
  }
})

test('followed redirects are served without caching uncached assets', async () => {
  const sw = worker()
  for (const path of ['/assets/app.js', next.script]) {
    sw.routes.set(path, () => {
      const res = redirected(new Response('sign-in page'))
      const clone = res.clone.bind(res)
      return Object.assign(res, {clone: () => redirected(clone())})
    })
    assert.equal(await (await sw.request(path)).text(), 'sign-in page')
  }
  assert.deepEqual([...sw.entries.keys()], [])
})

test('uncached assets with a successful response are cached for offline requests', async () => {
  const sw = worker()
  for (const path of ['/assets/app.js', next.script]) {
    sw.routes.set(path, () => new Response(path))
    assert.equal(await (await sw.request(path)).text(), path)
    sw.routes.delete(path)
    assert.equal(await (await sw.request(path)).text(), path)
  }
})
