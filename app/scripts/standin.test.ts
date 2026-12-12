import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {join} from 'node:path'
import {after, before, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {REMOTE_WRITER, startStandin, STANDIN_DATASET, type Standin} from './standin.ts'
import {appEnv} from './dev-standin.ts'

const APP = fileURLToPath(new URL('..', import.meta.url))
const TOKEN = 'fixture-session'
const REPLICA = 'fixture-replica'
const session = 'data:text/javascript,' + encodeURIComponent(`
  export const sessionToken = () => "${TOKEN}", sharedToken = () => false
  export const movedFrom = async (replica) => replica === "${REPLICA}" ? undefined : {moved: "${REPLICA}"}
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && /\/server\/(barkpark|sync)\.ts$/.test(context.parentURL ?? '')) {
      return {url: session, shortCircuit: true}
    }
    return next(/^\.\.?\/[\w/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const sync = await import('../src/server/sync.ts')
const prefs = await import('../src/server/prefs.ts')
const {readServerDoc} = await import('../src/sync/document-fields.ts')
hooks.deregister()

const DEV = {BARKEVER_STANDIN: '1'}
let standin: Standin
const env = process.env

before(async () => {
  standin = await startStandin({env: DEV, token: TOKEN, editor: 'off', quiet: true})
  process.env = {...DEV, BARKPARK_URL: standin.url, BARKPARK_DATASET: STANDIN_DATASET}
})

after(async () => {
  process.env = env
  await standin?.close()
})

const control = (path: string, method: string, body?: unknown) =>
  fetch(`${standin.url}/__standin${path}`, {method, body: body === undefined ? undefined : JSON.stringify(body)}).then((r) => r.json())

test('the stand-in refuses to start without BARKEVER_STANDIN=1, and never in production, on Vercel or under E2E', async () => {
  for (const env of [{}, {BARKEVER_STANDIN: 'true'}, {...DEV, NODE_ENV: 'production'}, {...DEV, VERCEL: '1'}, {...DEV, BARKEVER_E2E: '1'}]) {
    await assert.rejects(startStandin({env, editor: 'off'}), /local dev only|never runs/, JSON.stringify(env))
  }
})

test('npm run dev:standin refuses to start when the dev flag is missing', async () => {
  const {BARKEVER_STANDIN: _, ...rest} = env
  const run = promisify(execFile)(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/dev-standin.ts', '--no-app'], {cwd: APP, env: rest, timeout: 30_000})
  await assert.rejects(run, (e: {code?: number; stderr?: string}) => e.code === 2 && /BARKEVER_STANDIN=1/.test(e.stderr ?? ''))
  const scripts = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).scripts as Record<string, string>
  assert.match(scripts['dev:standin'], /^BARKEVER_STANDIN=1 node .*scripts\/dev-standin\.ts$/)
  assert.ok(!/standin/.test(scripts.build) && !/standin/.test(scripts.preview), 'build and preview never start the stand-in')
})

test('it listens on loopback above port 18000, never 8792 or 8793, and points vite dev at itself', () => {
  assert.ok(standin.port > 18000 && ![8792, 8793].includes(standin.port))
  assert.match(standin.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(standin.address().address, '127.0.0.1', 'the socket, not just the URL, is on loopback')
  const child = appEnv(standin, {BARKEVER_E2E: '1', BARKEVER_E2E_PASSWORD: 'x', BARKPARK_CLOUD_URL: 'https://cloud.invalid', BARKPARK_DATASET: 'production', PATH: '/bin'})
  assert.deepEqual(
    [child.BARKEVER_STANDIN, child.BARKEVER_SHARED_TOKEN, child.BARKPARK_URL, child.BARKPARK_TOKEN, child.BARKPARK_DATASET, child.PATH],
    ['1', '1', standin.url, TOKEN, STANDIN_DATASET, '/bin'],
  )
  for (const gone of ['BARKEVER_E2E', 'BARKEVER_E2E_PASSWORD', 'BARKPARK_CLOUD_URL']) assert.equal(child[gone], undefined, gone)
})

test('with port 0 the system picks the port, and the socket itself is bound to 127.0.0.1 only', async (t) => {
  const own = await startStandin({env: DEV, port: 0, editor: 'off', quiet: true})
  t.after(() => own.close())
  const bound = own.address()
  assert.deepEqual({address: bound.address, family: bound.family}, {address: '127.0.0.1', family: 'IPv4'}, 'never 0.0.0.0, :: or a LAN address')
  assert.equal(bound.port, own.port)
  assert.ok(bound.port > 18000 && ![8792, 8793].includes(bound.port), String(bound.port))
  assert.equal(own.url, `http://127.0.0.1:${bound.port}`)
})

test('the fixture holds notebooks, notes, Trash, tags and a conflict, all readable by the app', () => {
  assert.ok(standin.notebooks.length >= 1 && standin.notes.length >= 10)
  for (const doc of [...standin.notebooks, ...standin.notes]) assert.equal('_raw' in readServerDoc(doc), false, doc._id)
  assert.ok(standin.notes.filter((n) => n.trashed).length >= 1, 'Trash')
  assert.ok(standin.notes.some((n) => Array.isArray(n.tags) && n.tags.length), 'tags')
  assert.ok(standin.notes.some((n) => Array.isArray(n.conflicts) && n.conflicts.length), 'conflict')
})

test('the note list reads through the app’s own Barkpark client', async () => {
  const counts = await sync.counts()
  assert.deepEqual(counts, {note: standin.notes.length, notebook: standin.notebooks.length})
  const manifest = await sync.manifest()
  assert.equal(manifest.note.length, counts.note)
  assert.ok(manifest.note.every((row) => typeof row.rev === 'string' && row.rev))
  const notes = await sync.readAll('note')
  assert.equal(notes.length, counts.note)
  const [first] = await sync.docsById('note', ['fx-note-00'])
  assert.equal(first.title, 'Harbor redesign: kickoff')
  assert.deepEqual(await prefs.readPrefs(), {shortcuts: ['fx-note-00', 'fx-note-28'], recents: ['fx-note-02', 'fx-note-00', 'fx-note-11']})
  assert.equal((await prefs.pushRecent('fx-note-05'))[0], 'fx-note-05')
})

test('saving creates, patches with a revision check and deletes, and the listen stream carries each write', async () => {
  const ac = new AbortController()
  const stream = await sync.listen(String(standin.events.length), REPLICA, ac.signal)
  const reader = stream.body!.getReader()
  const created = await sync.mutate([{create: {_id: 'standin-new', _type: 'note', title: 'New', notebook: {_ref: 'fx-nb-inbox'}}}])
  assert.equal(created.status, 200)
  const rev = created.docs[0]!._rev
  const stale = await sync.mutate([{patch: {id: 'standin-new', type: 'note', set: {title: 'Late'}, ifRevisionID: 'not-the-rev'}}])
  assert.deepEqual([stale.status, stale.error], [412, 'revision_mismatch'])
  const saved = await sync.mutate([{patch: {id: 'standin-new', type: 'note', set: {title: 'Saved'}, unset: ['notebook'], ifRevisionID: rev}}])
  assert.equal(saved.status, 200)
  assert.equal(saved.docs[0]!.title, 'Saved')
  assert.equal('notebook' in saved.docs[0]!, false)
  assert.equal((await sync.mutate([{delete: {id: 'standin-new', type: 'note'}}])).status, 200)
  assert.deepEqual(await sync.docsById('note', ['standin-new']), [])

  let text = ''
  while ((text.match(/event: mutation/g) ?? []).length < 3) text += new TextDecoder().decode((await reader.read()).value)
  ac.abort()
  assert.match(text, /^event: welcome/)
  const frames = [...text.matchAll(/^event: mutation\ndata: (.*)$/gm)].map(([, json]) => JSON.parse(json))
  assert.deepEqual(frames.map((f) => [f.mutation, f.documentId]), [['create', 'standin-new'], ['update', 'standin-new'], ['delete', 'standin-new']])
  assert.deepEqual(frames.map((f) => f.eventId), frames.map((_, i) => frames[0].eventId + i))
})

test('a forced failure answers the next request and then clears; a remote edit arrives as another device', async () => {
  await control('/fail', 'POST', {op: 'mutate', status: 507})
  const patch = {patch: {id: 'fx-note-10', type: 'note', set: {title: 'Weekly sync, week 41 (moved)'}}}
  assert.deepEqual(await sync.mutate([patch]), {status: 507, docs: [], error: 'standin_forced_507'})
  assert.equal((await sync.mutate([patch])).status, 200)
  await control('/fail', 'POST', {op: 'query', status: 503, times: 0})
  await assert.rejects(sync.counts(), {status: 503})
  await assert.rejects(sync.counts(), {status: 503})
  await control('/fail', 'DELETE')
  assert.equal((await sync.counts()).notebook, standin.notebooks.length)
  assert.equal((await control('/fail', 'POST', {op: 'disk'})).error !== undefined, true)
  const {document} = await control('/edit', 'POST', {id: 'fx-note-01', set: {title: 'Changed elsewhere'}})
  assert.deepEqual([document.title, document.by], ['Changed elsewhere', REMOTE_WRITER])
})

test('without the dev token or outside its dataset it answers nothing, and it has no sign-in for a built app', async () => {
  const query = `${standin.url}/w/barkever/p/default/v1/data/query`
  assert.equal((await fetch(`${query}/${STANDIN_DATASET}/note`)).status, 401)
  assert.equal((await fetch(`${query}/${STANDIN_DATASET}/note`, {headers: {authorization: 'Bearer guess'}})).status, 401)
  assert.equal((await fetch(`${query}/production/note`, {headers: {authorization: `Bearer ${TOKEN}`}})).status, 404)
  assert.equal((await fetch(`${standin.url}/v1/auth/login`, {method: 'POST', body: '{}'})).status, 404)
  assert.equal((await fetch(`${standin.url}/v1/embed/canvas`)).status, 404)
})

test('the IndexedDB quota switch makes put and add throw QuotaExceededError until it is turned off', async () => {
  const kept = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  const prior = [g.IDBObjectStore, g.sessionStorage]
  class Store {
    name: string
    constructor(name: string) {
      this.name = name
    }
    put(v: unknown) { return v }
    add(v: unknown) { return v }
  }
  g.IDBObjectStore = Store
  g.sessionStorage = {getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k)}
  try {
    await import(new URL('./standin-quota.js', import.meta.url).href)
    const quota = g.standinQuota as (on?: boolean | string[]) => unknown
    const [notes, meta] = [new Store('notes'), new Store('meta')]
    assert.equal(notes.put(1), 1)
    quota()
    for (const write of [() => notes.put(1), () => meta.add(1)]) assert.throws(write, {name: 'QuotaExceededError'})
    quota(['notes'])
    assert.throws(() => notes.put(1), {name: 'QuotaExceededError'})
    assert.equal(meta.put(2), 2)
    assert.equal(kept.size, 1, 'kept for a reload in the same tab')
    quota(false)
    assert.equal(notes.put(3), 3)
    assert.equal(kept.size, 0)
  } finally {
    ;[g.IDBObjectStore, g.sessionStorage] = prior
  }
})

test('nothing the app ships imports the stand-in or the quota switch', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]))
  for (const file of [...files(join(APP, 'src')), join(APP, 'vite.config.ts')]) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /scripts\/(standin|dev-standin)|standin-quota/, file)
  }
})
