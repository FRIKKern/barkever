export type Precache = {build: string; files: string[]}

declare const PRECACHE: Precache

type Waiting = Event & {waitUntil(p: Promise<unknown>): void}
type Fetching = Waiting & {request: Request; respondWith(r: Promise<Response>): void}
type Worker = {skipWaiting(): Promise<void>; clients: {claim(): Promise<void>}}

const worker = self as unknown as Worker
const CACHE = `barkever-${PRECACHE.build}`
const SHELL = '/'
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

async function shell(c: Cache) {
  const res = await fetch(SHELL)
  if (usable(res)) await c.put(SHELL, res)
}

async function install() {
  await (await caches.open(CACHE)).addAll(PRECACHE.files)
  await worker.skipWaiting()
}

async function fill() {
  const c = await caches.open(CACHE)
  const missing = async (key: string, get: (c: Cache) => Promise<void>) => (await c.match(key)) || get(c).catch(() => undefined)
  await Promise.all([missing(SHELL, shell), missing(EDITOR, editor)])
}

async function activate() {
  for (const key of await caches.keys()) if (key.startsWith('barkever-') && key !== CACHE) await caches.delete(key)
  await worker.clients.claim()
  await fill()
}

async function page(e: Fetching) {
  const res = await fetch(e.request).catch(() => undefined)
  if (!res || res.status >= 500) return cachedOrError(SHELL, res)
  if (usable(res)) keep(e, SHELL, res.clone())
  return res
}

async function cachedOrError(path: string, res?: Response) {
  const hit = await caches.match(path, FOUND).catch(() => undefined)
  return hit ?? res ?? Response.error()
}

async function freshEditor(e: Fetching) {
  const res = await fetch(e.request).catch(() => undefined)
  if (!res || res.status >= 500) return cachedOrError(EDITOR, res)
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
  if (e.request.mode === 'navigate') {
    if (url.pathname === SHELL) e.respondWith(page(e))
  } else if (url.pathname === EDITOR) e.respondWith(freshEditor(e))
  else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith(EDITOR_ASSETS)) e.respondWith(stored(e))
})
