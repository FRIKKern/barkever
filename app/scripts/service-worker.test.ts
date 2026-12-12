import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {offlineSession as offline} from '../src/lib/offline-session.ts'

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
const expires = Math.floor(Date.now() / 1000) + 60
const alice = `${'a'.repeat(64)}.${'a'.repeat(64)}.${expires}`
const bob = `${'b'.repeat(64)}.${'b'.repeat(64)}.${expires}`
const shell = (owner: string, body: string) => new Response(`<html><head></head><body>${body}</body></html>`, {
  headers: {[offline.header]: owner, 'content-type': 'text/html'},
})
const proof = (owner: string) => new Response(null, {status: 204, headers: {[offline.header]: owner}})

function worker() {
  const routes = new Map<string, () => Response | Promise<Response>>()
  const entries = new Map<string, Response>()
  const storage = new Map([[cacheName, entries]])
  const cookies = new Map<string, string>()
  const requests: string[] = []
  const fetch = async (request: string | Request) => {
    const {pathname: path} = urlOf(request)
    requests.push(path)
    const route = routes.get(path)
    if (!route) throw new TypeError('network unavailable')
    const response = await route()
    if (typeof request !== 'string' && request.redirect === 'error' && response.redirected) throw new TypeError('redirect disallowed')
    return response
  }
  const cache = (stored: Map<string, Response>) => ({
    match: async (request: string | Request) => stored.get(keyOf(request))?.clone(),
    delete: async (request: string | Request) => stored.delete(keyOf(request)),
    put: async (request: string | Request, response: Response) => { stored.set(keyOf(request), response.clone()) },
    addAll: async (assets: (string | Request)[]) => {
      const keys = assets.map(keyOf)
      assert.equal(new Set(keys).size, keys.length)
      const responses = await Promise.all(assets.map(fetch))
      if (responses.some((response) => !response.ok)) throw new TypeError('precache failed')
      keys.forEach((key, index) => stored.set(key, responses[index]))
    },
  })
  type FetchEvent = {request: Request; respondWith(promise: Promise<Response>): void; waitUntil(promise: Promise<unknown>): void}
  const handlers = new Map<string, (event: FetchEvent) => void>()
  const caches = {
    open: async (name: string) => {
      if (!storage.has(name)) storage.set(name, new Map())
      return cache(storage.get(name)!)
    },
    keys: async () => [...storage.keys()],
    delete: async (name: string) => storage.delete(name),
    match: async (request: string | Request, {cacheName}: MultiCacheQueryOptions) => storage.get(cacheName!)?.get(keyOf(request))?.clone(),
  }
  runInNewContext(source, {
    PRECACHE: {build: 'test', files: []}, OFFLINE: offline, AbortSignal, Request, Response, Headers, URL,
    location: {origin}, fetch, caches,
    self: {cookieStore: {get: async (name: string) => cookies.has(name) ? {value: cookies.get(name)} : null}},
    addEventListener: (type: string, handler: (event: FetchEvent) => void) => handlers.set(type, handler),
  })
  async function request(path: string, mode: RequestMode = 'cors', method = 'GET') {
    const request = new Request(new URL(path, origin), {method})
    Object.defineProperty(request, 'mode', {value: mode})
    const waits: Promise<unknown>[] = []
    let response: Promise<Response> | undefined
    handlers.get('fetch')!({request, respondWith: (promise) => { response = promise }, waitUntil: (promise) => waits.push(promise)})
    const result = await (response ?? fetch(request).catch(() => Response.error()))
    await Promise.all(waits)
    return result
  }
  const session = (owner: string) => {
    cookies.set(offline.cookie, owner)
    routes.set(offline.probe, () => proof(owner))
  }
  return {routes, entries, storage, requests, request, match: cache(entries).match, caches, session}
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

test('a navigation redirect to sign-in invalidates the cached shell', async () => {
  const sw = worker()
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'app shell'))
  assert.match(await (await sw.request('/', 'navigate')).text(), /app shell/)
  sw.routes.set('/', () => Object.defineProperties(new Response('sign-in page'), {
    redirected: {value: true}, url: {value: origin + '/sign-in'},
  }))
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'sign-in page')
  sw.routes.clear()
  assert.equal((await sw.request('/', 'navigate')).type, 'error')
})

test('a note URL reopens the last good shell during server outages and picks up the fresh shell on recovery', async () => {
  const sw = worker()
  const note = '/?n=offline-note'
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'first shell'))
  const online = await sw.request(note, 'navigate')
  assert.match(await online.text(), /first shell/)
  assert.equal(online.headers.get(offline.localCopy), null)

  for (const status of [500, 502, 503, 504]) {
    sw.routes.set('/', () => new Response('outage', {status}))
    const response = await sw.request(note, 'navigate')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get(offline.localCopy), '1')
    const html = await response.text()
    assert.match(html, /first shell/)
    assert.match(html, /<meta name="barkever-local-copy" content="1">/)
  }
  sw.routes.delete('/')
  assert.match(await (await sw.request(note, 'navigate')).text(), /first shell/)

  sw.routes.set('/', () => shell(alice, 'fresh shell'))
  assert.match(await (await sw.request(note, 'navigate')).text(), /fresh shell/)
  sw.routes.delete('/')
  assert.match(await (await sw.request('/', 'navigate')).text(), /fresh shell/)
})

test('a different signed-in account, workspace or session cannot use the previous shell', async () => {
  const note = '/?n=alice-note'
  for (const replacement of [bob, alice.replace(/^a{64}/, 'c'.repeat(64)), alice.replace(/\.a{64}\./, `.${'d'.repeat(64)}.`)]) {
    const sw = worker()
    sw.session(alice)
    sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
    await sw.request(note, 'navigate')
    sw.routes.set(offline.probe, () => proof(replacement))
    sw.routes.set('/', () => new Response('try again later', {status: 503}))
    const response = await sw.request(note, 'navigate')
    assert.equal(response.status, 503)
    assert.equal(await response.text(), 'try again later')
    assert.deepEqual([...sw.storage.keys()], [cacheName])
  }
})

test('a successful account switch removes the old shell before the new account opens a note', async () => {
  const sw = worker()
  let finish!: (response: Response) => void
  sw.routes.set('/_serverFn/sign-in', () => new Promise((resolve) => { finish = resolve }))
  const signingIn = sw.request('/_serverFn/sign-in', 'cors', 'POST')
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
  await sw.request('/', 'navigate')
  assert.equal(sw.storage.size, 2)
  finish(proof(bob))
  await signingIn
  assert.deepEqual([...sw.storage.keys()], [cacheName])
  sw.session(bob)
  sw.routes.set('/', () => shell(bob, 'Bob’s replica'))
  await sw.request('/', 'navigate')
  sw.routes.set('/', () => new Response('outage', {status: 503}))
  assert.match(await (await sw.request('/', 'navigate')).text(), /Bob’s replica/)
})

test('a network failure cannot use a shell after its browser session expires', async () => {
  const sw = worker()
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
  await sw.request('/', 'navigate')
  sw.session(alice.replace(/\d+$/, '1'))
  sw.routes.clear()
  assert.equal((await sw.request('/', 'navigate')).type, 'error')
})

test('a known access denial clears every private shell, including one still in flight', async () => {
  for (const status of [401, 403]) {
    const sw = worker()
    sw.session(alice)
    sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
    await sw.request('/', 'navigate')
    let finish!: (response: Response) => void
    sw.routes.set('/', () => new Promise((resolve) => { finish = resolve }))
    const inFlight = sw.request('/?n=alice-note', 'navigate')
    sw.routes.set('/api/listen', () => new Response('denied', {status}))
    assert.equal((await sw.request('/api/listen')).status, status)
    finish(shell(alice, 'obsolete Alice replica'))
    await inFlight
    assert.deepEqual([...sw.storage.keys()], [cacheName])
    sw.routes.set('/', () => new Response('outage', {status: 503}))
    assert.equal((await sw.request('/', 'navigate')).status, 503)
  }
})

test('sign-out invalidates the private cache even when its request fails', async () => {
  const sw = worker()
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
  await sw.request('/', 'navigate')
  sw.routes.set('/sign-out', () => new Response('outage', {status: 503}))
  assert.equal((await sw.request('/sign-out', 'navigate', 'POST')).status, 503)
  assert.deepEqual([...sw.storage.keys()], [cacheName])
  sw.routes.delete('/')
  assert.equal((await sw.request('/', 'navigate')).type, 'error')
})

test('a 5xx keeps the original response unless the server can still identify the account', async () => {
  const sw = worker()
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'Alice’s replica'))
  await sw.request('/', 'navigate')
  sw.routes.set('/', () => new Response('outage', {status: 503, headers: {'retry-after': '60'}}))
  for (const status of [503, 401]) {
    sw.routes.set(offline.probe, () => new Response(null, {status}))
    const response = await sw.request('/', 'navigate')
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('retry-after'), '60')
  }
  assert.deepEqual([...sw.storage.keys()], [cacheName])
})

test('4xx navigation errors reach the user even when the root shell is cached', async () => {
  const sw = worker()
  sw.session(alice)
  for (const status of [404, 499, 401, 403]) {
    sw.routes.set('/', () => shell(alice, 'cached shell'))
    await sw.request('/', 'navigate')
    sw.routes.set('/', () => new Response(`HTTP ${status}`, {status}))
    const response = await sw.request('/?n=offline-note', 'navigate')
    assert.equal(response.status, status)
    assert.equal(await response.text(), `HTTP ${status}`)
    assert.equal(sw.storage.size, status === 401 || status === 403 ? 1 : 2)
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
  sw.session(alice)
  sw.routes.set('/', () => shell(alice, 'cached shell'))
  await sw.request('/', 'navigate')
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
