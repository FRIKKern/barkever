export type Precache = {build: string; files: string[]}

declare const PRECACHE: Precache
declare const OFFLINE: typeof import('../lib/offline-session').offlineSession

type Waiting = Event & {waitUntil(p: Promise<unknown>): void}
type Fetching = Waiting & {request: Request; respondWith(r: Promise<Response>): void}
type Worker = {
  skipWaiting(): Promise<void>
  clients: {claim(): Promise<void>}
  cookieStore?: {get(name: string): Promise<{value: string} | null>}
}

const worker = self as unknown as Worker
const CACHE = `barkever-${PRECACHE.build}`
const SHELL = '/'
const EDITOR = '/editor-files'
const EDITOR_ASSETS = '/editor-assets/v/'
const FOUND = {cacheName: CACHE, ignoreVary: true}
const SHELL_PREFIX = `${OFFLINE.cachePrefix}${PRECACHE.build}:`
const shellCache = (owner: string) => SHELL_PREFIX + owner
let revision = 0
let activeOwner: string | undefined
let blocked = false
let cacheWork = Promise.resolve()

function ordered<T>(doWork: () => Promise<T>): Promise<T> {
  const next = cacheWork.then(doWork)
  cacheWork = next.then(() => {}, () => {})
  return next
}

function validOwner(value?: string | null) {
  const match = value?.match(/^[a-f0-9]{64}\.[a-f0-9]{64}\.(\d{1,12})$/)
  return match && Number(match[1]) * 1000 > Date.now() ? value! : undefined
}

async function browserOwner() {
  const cookie = await worker.cookieStore?.get(OFFLINE.cookie).catch(() => null)
  return validOwner(cookie?.value)
}

async function dropShells(keep?: string) {
  const names = await caches.keys()
  await Promise.all(names.filter((name) => name !== keep && name.startsWith(OFFLINE.cachePrefix)).map((name) => caches.delete(name)))
  await (await caches.open(CACHE)).delete(SHELL)
}

function deny() {
  revision++
  blocked = true
  activeOwner = undefined
  return ordered(dropShells)
}

const denied = (res: Response) => res.status === 401 || res.status === 403 || res.headers.get(OFFLINE.header) === 'ended'

async function observe(res: Response, saveShell: boolean) {
  if (!usable(res)) return
  const owner = validOwner(res.headers.get(OFFLINE.header))
  if (!owner) return
  const changed = owner !== activeOwner
  if (changed) revision++
  const saving = revision
  activeOwner = owner
  if (changed) await dropShells(shellCache(owner))
  if (revision !== saving) return
  if (saveShell && res.headers.get('content-type')?.includes('text/html')) {
    await (await caches.open(shellCache(owner))).put(SHELL, res.clone())
    if (revision === saving) blocked = false
  }
}

async function record(res: Response, started: number, saveShell = false) {
  const signIn = saveShell && (res.type === 'opaqueredirect' || (res.redirected && URL.parse(res.url)?.pathname === '/sign-in'))
  const update = denied(res) || signIn
    ? deny()
    : ordered(async () => { if (revision === started) await observe(res, saveShell) })
  await update.catch(() => undefined)
  return res
}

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

async function fillShell() {
  const started = revision
  const owner = await browserOwner()
  if (owner && (await caches.match(SHELL, {cacheName: shellCache(owner)}))) return
  await record(await fetch(SHELL, {cache: 'no-store'}), started, true)
}

async function install() {
  await (await caches.open(CACHE)).addAll(PRECACHE.files)
  await worker.skipWaiting()
}

async function fill() {
  const c = await caches.open(CACHE)
  if (!(await c.match(EDITOR))) await editor(c).catch(() => undefined)
}

async function activate() {
  for (const key of await caches.keys()) if (key.startsWith('barkever-') && key !== CACHE && !key.startsWith(SHELL_PREFIX)) await caches.delete(key)
  await worker.clients.claim()
  await Promise.all([fill(), fillShell().catch(() => undefined)])
}

async function page(e: Fetching) {
  const started = revision
  const res = await fetch(e.request).catch(() => undefined)
  if (res && (res.status < 500 || denied(res))) return record(res, started, true)
  const checked = res && await fetch(OFFLINE.probe, {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000)}).catch(() => undefined)
  const original = res ?? Response.error()
  if (checked && denied(checked)) {
    await deny().catch(() => undefined)
    return original
  }
  return ordered(async () => {
    if (revision !== started) return original
    if (checked) await observe(checked, false)
    if (blocked) return original
    const checking = revision
    const owner = res
      ? (checked?.status === 204 && validOwner(checked.headers.get(OFFLINE.header)))
      : await browserOwner()
    if (!owner) return original
    const hit = await caches.match(SHELL, {cacheName: shellCache(owner)})
    if (!hit || hit.headers.get(OFFLINE.header) !== owner) return original
    const copy = await asLocalCopy(hit)
    return checking === revision && copy ? copy : original
  }).catch(() => original)
}

async function asLocalCopy(hit: Response) {
  const html = await hit.text()
  if (!html.includes('</head>')) return
  const headers = new Headers(hit.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  headers.set('cache-control', 'no-store')
  headers.set(OFFLINE.localCopy, '1')
  return new Response(html.replace('</head>', `<meta name="${OFFLINE.localCopy}" content="1"></head>`), {headers})
}

async function sessionRequest(e: Fetching, signOut: boolean) {
  if (signOut) await deny().catch(() => undefined)
  const started = revision
  const res = await fetch(e.request).catch(() => Response.error())
  return record(res, e.request.method === 'POST' ? revision : started)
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
addEventListener('message', (event: Event) => {
  const e = event as Waiting & MessageEvent<unknown>
  if (e.data === 'forget') e.waitUntil(deny())
  if (e.data === 'keep') e.waitUntil(Promise.all([worker.clients.claim(), fill(), fillShell().catch(() => undefined)]))
})
addEventListener('fetch', (event) => {
  const e = event as Fetching
  const url = new URL(e.request.url)
  if (url.origin !== location.origin) return
  const signOut = url.pathname === '/sign-out' && e.request.method === 'POST'
  if (signOut || url.pathname === '/sign-in' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/_serverFn/')) {
    e.respondWith(sessionRequest(e, signOut))
    return
  }
  if (e.request.method !== 'GET') return
  if (e.request.mode === 'navigate') {
    if (url.pathname === SHELL) e.respondWith(page(e))
  } else if (url.pathname === EDITOR) e.respondWith(freshEditor(e))
  else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith(EDITOR_ASSETS)) e.respondWith(stored(e))
})
