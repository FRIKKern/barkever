import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {OFFLINE_TEXT, OFFLINE_TITLE, TRY_AGAIN, offlinePage} from '../src/worker/offline-page.ts'

const origin = 'https://offline.example'
const cacheName = 'barkever-static-test'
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
const NOTES = 'Alice’s private note: harbor redesign'
const appPage = () => new Response(`<html><head></head><body>${NOTES}</body></html>`, {headers: {'content-type': 'text/html'}})

function worker({files = [] as string[]} = {}) {
  const routes = new Map<string, () => Response | Promise<Response>>()
  const entries = new Map<string, Response>()
  const storage = new Map([[cacheName, entries]])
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
    delete: async (request: string | Request, options?: CacheQueryOptions) => {
      const {pathname} = urlOf(request)
      const keys = options?.ignoreSearch ? [...stored.keys()].filter((key) => urlOf(key).pathname === pathname) : [keyOf(request)]
      return keys.map((key) => stored.delete(key)).includes(true)
    },
    put: async (request: string | Request, response: Response) => { stored.set(keyOf(request), response.clone()) },
    addAll: async (assets: (string | Request)[]) => {
      const keys = assets.map(keyOf)
      assert.equal(new Set(keys).size, keys.length)
      const responses = await Promise.all(assets.map(fetch))
      if (responses.some((response) => !response.ok)) throw new TypeError('precache failed')
      keys.forEach((key, index) => stored.set(key, responses[index]))
    },
  })
  type Event = {request: Request; respondWith(promise: Promise<Response>): void; waitUntil(promise: Promise<unknown>): void}
  const handlers = new Map<string, (event: Event) => void>()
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
    PRECACHE: {build: 'test', files}, OFFLINE_PAGE: offlinePage, Request, Response, Headers, URL,
    location: {origin}, fetch, caches,
    self: {skipWaiting: async () => {}, clients: {claim: async () => {}}},
    addEventListener: (type: string, handler: (event: Event) => void) => handlers.set(type, handler),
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
  async function lifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = []
    handlers.get(type)!({waitUntil: (promise: Promise<unknown>) => waits.push(promise)} as unknown as Event)
    await Promise.all(waits)
  }
  const stored = () => [...storage].flatMap(([name, cached]) => [...cached.keys()].map((key) => `${name} ${key}`))
  return {routes, entries, storage, requests, request, lifecycle, stored, match: cache(entries).match, caches}
}

async function isOfflinePage(response: Response) {
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match(response.headers.get('content-type') ?? '', /^text\/html/)
  const html = await response.text()
  assert.equal(html, offlinePage)
  assert.ok(!html.includes(NOTES))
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


test('a server error or a network failure on a GET navigation gets the static offline page, never someone’s notes', async () => {
  const sw = worker()
  for (const name of [cacheName, 'barkever-test', 'barkever-shell-test:alice']) (await sw.caches.open(name)).put('/', appPage())
  for (const path of ['/', '/?n=fx-note-01', '/sign-in', '/missing']) {
    for (const status of [500, 502, 503, 599]) {
      sw.routes.set(urlOf(path).pathname, () => new Response('outage', {status, headers: {'retry-after': '60'}}))
      await isOfflinePage(await sw.request(path, 'navigate'))
    }
    sw.routes.delete(urlOf(path).pathname)
    await isOfflinePage(await sw.request(path, 'navigate'))
  }
})

test('the offline page names no one, explains the outage in one line and offers Try again', () => {
  for (const words of [OFFLINE_TITLE, OFFLINE_TEXT, `onclick="location.reload()" data-testid="try-again">${TRY_AGAIN}</button>`]) assert.ok(offlinePage.includes(words), words)
  assert.ok(!/[\w.+-]+@[\w-]+\.\w|replica|barkever-owner|note-row|<link|src=/.test(offlinePage))
  assert.match(offlinePage, /prefers-color-scheme: dark/)
})

test('successful and 4xx navigations reach the page unchanged, and the worker stores none of them', async () => {
  const sw = worker()
  sw.routes.set('/', appPage)
  const page = await sw.request('/', 'navigate')
  assert.equal(page.status, 200)
  assert.equal(await page.text(), `<html><head></head><body>${NOTES}</body></html>`)
  for (const status of [401, 403, 404, 499]) {
    sw.routes.set('/', () => new Response(`HTTP ${status}`, {status}))
    const response = await sw.request('/?n=fx-note-01', 'navigate')
    assert.equal(response.status, status)
    assert.equal(await response.text(), `HTTP ${status}`)
  }
  sw.routes.set('/', () => redirected(new Response('sign-in page')))
  assert.equal(await (await sw.request('/', 'navigate')).text(), 'sign-in page')
  assert.deepEqual(sw.stored(), [])
})

test('signed-in HTML and API answers pass through without the worker storing them', async () => {
  const sw = worker()
  for (const path of ['/', '/_serverFn/me', '/api/listen', '/sign-in']) sw.routes.set(path, appPage)
  for (const [path, mode, method] of [['/', 'cors', 'GET'], ['/_serverFn/me', 'cors', 'GET'], ['/api/listen', 'cors', 'GET'], ['/sign-in', 'navigate', 'POST'], ['/', 'navigate', 'POST']] as const) {
    assert.equal(await (await sw.request(path, mode, method)).text(), `<html><head></head><body>${NOTES}</body></html>`)
  }
  sw.routes.clear()
  for (const path of ['/_serverFn/me', '/api/listen']) assert.equal((await sw.request(path)).type, 'error')
  assert.deepEqual(sw.stored(), [])
})

test('installing drops every cached page before the old worker can serve it, and activation keeps only the new static cache', async () => {
  const sw = worker({files: ['/assets/app-next.js']})
  sw.routes.set('/assets/app-next.js', () => new Response('next app'))
  const previous = await sw.caches.open('barkever-test')
  await previous.put('/', appPage())
  await previous.put('/?n=fx-note-01', appPage())
  await previous.put('/assets/app-old.js', new Response('old app'))
  await (await sw.caches.open('barkever-shell-test:alice')).put('/', appPage())
  await (await sw.caches.open('unrelated')).put('/anything', new Response('kept nowhere'))
  await sw.entries.set('/', appPage())

  await sw.lifecycle('install')
  assert.equal(await sw.caches.match('/', {cacheName: 'barkever-test', ignoreVary: true}), undefined, 'the old worker finds no page to fall back to')
  assert.deepEqual(sw.stored().filter((entry) => entry.includes(' /?') || entry.endsWith(' /')), [])
  assert.equal(await (await sw.caches.match('/assets/app-old.js', {cacheName: 'barkever-test'}))?.text(), 'old app', 'open tabs of the old build still load their assets')

  await sw.lifecycle('activate')
  assert.deepEqual([...sw.storage.keys()], [cacheName])
  assert.deepEqual(sw.stored(), [`${cacheName} /assets/app-next.js`])
})

test('a reused build stamp cannot keep the old page, because the static cache has its own name', async () => {
  const sw = worker()
  await (await sw.caches.open('barkever-test')).put('/', appPage())
  await sw.lifecycle('install')
  await sw.lifecycle('activate')
  assert.deepEqual([...sw.storage.keys()], [cacheName])
  sw.routes.clear()
  await isOfflinePage(await sw.request('/', 'navigate'))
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
