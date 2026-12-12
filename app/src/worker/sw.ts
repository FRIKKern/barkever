export type Precache = {build: string; files: string[]}

declare const PRECACHE: Precache
declare const OFFLINE_PAGE: string

type Waiting = Event & {waitUntil(p: Promise<unknown>): void}
type Fetching = Waiting & {request: Request; respondWith(r: Promise<Response>): void}
type Worker = {skipWaiting(): Promise<void>; clients: {claim(): Promise<void>}}

const worker = self as unknown as Worker
const CACHE = `barkever-static-${PRECACHE.build}`
const PAGE = '/'
const EDITOR = '/editor-files'
const EDITOR_ASSETS = '/editor-assets/v/'
const FOUND = {cacheName: CACHE, ignoreVary: true}

const keep = (e: Waiting, key: RequestInfo, res: Response) => {
  if (usable(res)) e.waitUntil(caches.open(CACHE).then((c) => c.put(key, res)))
}

const versionedAsset = (path: unknown): path is string =>
  typeof path === 'string' && /^\/editor-assets\/v\/[\w./-]+$/.test(path) && !path.includes('..')

async function keepEditor(c: Cache, res: Response) {
  const files = (await res.clone().json()) as {script?: unknown; styles?: unknown} | null
  if (!versionedAsset(files?.script) || !Array.isArray(files.styles) || !files.styles.every(versionedAsset)) return
  const paths = [...new Set([files.script, ...files.styles])]
  const hits = await Promise.all(paths.map((path) => c.match(path, {ignoreVary: true})))
  const missing = paths.filter((_, i) => !hits[i])
  if (missing.length) await c.addAll(missing.map((path) => new Request(new URL(path, location.origin), {redirect: 'error'})))
  await c.put(EDITOR, res)
}

const usable = (res: Response) => res.ok && !res.redirected

async function editor(c: Cache) {
  const res = await fetch(EDITOR)
  if (usable(res)) await keepEditor(c, res)
}

async function forgetPages() {
  for (const name of await caches.keys()) await (await caches.open(name)).delete(PAGE, {ignoreSearch: true, ignoreVary: true})
}

async function install() {
  await forgetPages()
  await (await caches.open(CACHE)).addAll(PRECACHE.files)
  await worker.skipWaiting()
}

async function fill() {
  const c = await caches.open(CACHE)
  if (!(await c.match(EDITOR))) await editor(c).catch(() => undefined)
}

async function activate() {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name)
  await worker.clients.claim()
  await fill()
}

const offline = () =>
  new Response(OFFLINE_PAGE, {status: 503, headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}})

async function page(e: Fetching) {
  const res = await fetch(e.request).catch(() => undefined)
  return res && res.status < 500 ? res : offline()
}

async function freshEditor(e: Fetching) {
  const res = await fetch(e.request).catch(() => undefined)
  if (!res || res.status >= 500) {
    const hit = await caches.match(EDITOR, FOUND).catch(() => undefined)
    return hit ?? res ?? Response.error()
  }
  if (usable(res)) {
    const copy = res.clone()
    e.waitUntil(caches.open(CACHE).then((c) => keepEditor(c, copy)).catch(() => undefined))
  }
  return res
}

async function stored(e: Fetching) {
  const hit = await caches.match(e.request, FOUND)
  if (hit) return hit
  const res = await fetch(e.request)
  keep(e, e.request, res.clone())
  return res
}

addEventListener('install', (e) => (e as Waiting).waitUntil(install()))
addEventListener('activate', (e) => (e as Waiting).waitUntil(activate()))
addEventListener('message', (e: Event) => (e as Waiting).waitUntil(Promise.all([worker.clients.claim(), fill()])))
addEventListener('fetch', (event) => {
  const e = event as Fetching
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (e.request.mode === 'navigate') e.respondWith(page(e))
  else if (url.pathname === EDITOR) e.respondWith(freshEditor(e))
  else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith(EDITOR_ASSETS)) e.respondWith(stored(e))
})
