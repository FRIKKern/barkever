// A local stand-in for Barkpark, for dev screens only (see CONTRIBUTING.md, "See screens without Barkpark").
// It holds a fixture dataset in memory and answers the few routes app/src/server/ calls.
// It never runs in production: startStandin() refuses unless BARKEVER_STANDIN=1, and
// app/src/server/config.ts refuses the stand-in dataset or flag outside a loopback dev setup.
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http'
import type {AddressInfo} from 'node:net'
import {barkpark, type Server as DocServer} from '../src/chaos/server.ts'
import type {NoteDoc} from '../src/replica/note.ts'
import type {ServerDoc} from '../src/server/sync.ts'
import type {Frame} from '../src/sync/stream.ts'

export const STANDIN_DATASET = 'standin'
export const STANDIN_FIRST_PORT = 18300
export const STANDIN_APP_PORT = 18310
const RESERVED = new Set([8792, 8793])
const BASE = '/w/barkever/p/default'
const EDITOR = 'https://guerrilla.barkpark.cloud'
const FIXTURE = new URL('../../fixtures/notes.ndjson', import.meta.url)
export const REMOTE_WRITER = 'standin-other-device'

type Json = Record<string, unknown>
type Op = 'query' | 'mutate' | 'listen' | 'prefs' | 'canvas'
type Failure = {op: Op; status?: number; code?: string; delayMs?: number; times: number}
export type StandinOptions = {env?: NodeJS.ProcessEnv; port?: number; token?: string; editor?: string | 'off'; quiet?: boolean}
export type Standin = Awaited<ReturnType<typeof startStandin>>

export function requireStandinEnv(env: NodeJS.ProcessEnv = process.env): void {
  if (env.BARKEVER_STANDIN !== '1') throw new Error('The stand-in Barkpark is for local dev only. Start it with `npm run dev:standin` in app/, which sets BARKEVER_STANDIN=1.')
  if (env.NODE_ENV === 'production' || env.VERCEL || env.BARKEVER_E2E === '1') throw new Error('The stand-in Barkpark never runs with NODE_ENV=production, on Vercel or under E2E.')
}

const listen = (server: Server, port: number) =>
  new Promise<boolean>((resolve, reject) => {
    const fail = (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? resolve(false) : reject(e))
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail)
      resolve(true)
    })
  })

export async function freePort(from: number): Promise<number> {
  const probe = createServer()
  try {
    return await claim(probe, from)
  } finally {
    probe.close()
  }
}

const allowed = (port: number) => Number.isSafeInteger(port) && port > 18000 && port <= 65_535 && !RESERVED.has(port)

async function claim(server: Server, from: number): Promise<number> {
  if (from === 0) {
    await listen(server, 0)
    const {port} = server.address() as AddressInfo
    if (allowed(port)) return port
    await new Promise((done) => server.close(done))
    throw new Error(`The system gave port ${port}; the stand-in uses ports above 18000, never 8792 or 8793.`)
  }
  if (!Number.isSafeInteger(from) || from <= 18000 || from > 65_000) throw new Error(`The stand-in uses ports above 18000, not ${from}.`)
  for (let port = from; port < from + 200; port++) {
    if (RESERVED.has(port)) continue
    if (await listen(server, port)) return port
  }
  throw new Error(`No free port in ${from}–${from + 199}.`)
}

const day = (h: number) => new Date(Date.UTC(2026, 11, 1, 9) - h * 3_600_000).toISOString()

export function fixtureDocs(): ServerDoc[] {
  const lines = readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean)
  const docs = lines.map((line, i) => ({...JSON.parse(line), _updatedAt: day(i)}) as Json & {_id: string; _type: string})
  const note = (id: string) => docs.find((d) => d._id === id)!
  for (const id of ['fx-note-26', 'fx-note-27', 'fx-note-47']) note(id).trashed = day(2)
  Object.assign(note('fx-note-02'), {
    conflicts: [{
      _key: 'standin-copy-1',
      by: REMOTE_WRITER,
      at: day(1),
      title: 'Harbor redesign: wireframes (laptop copy)',
      body: {blocks: [{id: 'fx-note-02-p0', type: 'paragraph', content: [{type: 'text', value: 'Four wireframe rounds. Round two kept the carousel.'}]}]},
      clash: ['title', 'body'],
    }],
  })
  return docs as unknown as ServerDoc[]
}

const bare = (id: string) => id.replace(/^drafts\./, '')
const omit = (doc: Json, keys: unknown) => Object.fromEntries(Object.entries(doc).filter(([k]) => !(Array.isArray(keys) && keys.includes(k))))

async function body(req: IncomingMessage): Promise<Json> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString()
  return text ? JSON.parse(text) : {}
}

export async function startStandin(options: StandinOptions = {}) {
  requireStandinEnv(options.env ?? process.env)
  const token = options.token ?? `standin-${randomBytes(18).toString('base64url')}`
  const editor = options.editor ?? EDITOR
  const docs = new Map<string, DocServer>()
  const gone = new Set<string>()
  const events: Frame[] = []
  const streams = new Set<ServerResponse>()
  const prefs = new Map<string, string[]>([['barkever.shortcuts', ['fx-note-00', 'fx-note-28']], ['barkever.recents', ['fx-note-02', 'fx-note-00', 'fx-note-11']]])
  const assets = new Map<string, {bytes: Buffer; type: string}>()
  let failure: Failure | undefined

  const send = (res: ServerResponse, f: Frame) => res.write(`id: ${f.eventId}\nevent: mutation\ndata: ${JSON.stringify(f)}\n\n`)
  const emit = (f: Omit<Frame, 'eventId'>) => {
    const frame = {...f, eventId: events.length + 1} as Frame
    events.push(frame)
    for (const res of streams) send(res, frame)
  }
  const track = (doc: ServerDoc) => barkpark(doc as unknown as NoteDoc, ({eventId: _, ...f}) => emit(f))
  for (const doc of fixtureDocs()) docs.set(doc._id, track(doc))

  const doc = (id: string) => docs.get(bare(id))
  const typed = (type: string) => [...docs.values()].map((d) => d.doc as unknown as ServerDoc).filter((d) => d._type === type)

  function edit(id: string, set: Json = {}, unset?: unknown, who?: string) {
    const d = doc(id)!
    return d.raw((n) => ({...omit({...n, ...set}, unset), ...(who && {by: who}), _updatedAt: new Date().toISOString()}) as NoteDoc) as unknown as ServerDoc
  }

  type Mutation = {create?: Json; patch?: {id: string; set?: Json; unset?: string[]; ifRevisionID?: string}; delete?: {id: string; ifRevisionID?: string}}
  function mutate(mutations: Mutation[]): {status: number; body: Json} {
    const refuse = (status: number, code: string) => ({status, body: {error: {code}}})
    for (const m of mutations) {
      const [op] = Object.keys(m)
      if (m.create) {
        const id = bare(String(m.create._id ?? ''))
        if (m.create._type !== 'note' && m.create._type !== 'notebook') return refuse(400, 'standin_unknown_type')
        if (id && (doc(id) || gone.has(id))) return refuse(409, 'document_exists')
      } else if (m.patch || m.delete) {
        const {id, ifRevisionID} = (m.patch ?? m.delete)!
        const d = doc(String(id))
        if (!d) return refuse(404, 'document_not_found')
        if (ifRevisionID !== undefined && ifRevisionID !== d.doc._rev) return refuse(412, 'revision_mismatch')
      } else return refuse(400, `standin_unsupported_${op}`)
    }
    const results = mutations.map((m) => {
      if (m.create) {
        const id = bare(String(m.create._id || `standin-${randomBytes(6).toString('hex')}`))
        const created = {...m.create, _id: id, _updatedAt: new Date().toISOString()} as unknown as ServerDoc
        const d = track(created)
        docs.set(id, d)
        emit({mutation: 'create', type: created._type, documentId: id, rev: d.doc._rev!, previousRev: null, result: d.doc as unknown as ServerDoc})
        return {id, operation: 'create', document: d.doc}
      }
      if (m.patch) return {id: bare(m.patch.id), operation: 'update', document: edit(m.patch.id, m.patch.set, m.patch.unset)}
      const id = bare(m.delete!.id)
      const before = doc(id)!.doc as unknown as ServerDoc
      docs.delete(id)
      gone.add(id)
      emit({mutation: 'delete', type: before._type, documentId: id, rev: '', previousRev: before._rev, result: null as unknown as ServerDoc})
      return {id: m.delete!.id, operation: 'delete', document: null}
    })
    return {status: 200, body: {results}}
  }

  function query(type: string, params: URLSearchParams) {
    const ids = params.get('filter[_id][in]')?.split(',').map(bare)
    const matched = typed(type).filter((d) => !ids || ids.includes(d._id)).sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0))
    const offset = Number(params.get('offset') ?? 0)
    const limit = Number(params.get('limit') ?? 100)
    const page = matched.slice(offset, offset + limit)
    const documents = params.get('fields') === '_none' ? page.map(({_id, _type, _rev}) => ({_id, _type, _rev})) : page
    return {result: {documents, hasMore: offset + limit < matched.length, ...(params.get('count') === 'true' && {total: matched.length})}}
  }

  function pref(key: string, change?: Json) {
    if (change) {
      const ids = (prefs.get(key) ?? []).filter((id) => id !== change.item)
      const item = String(change.item)
      if (change.op === 'push_front') ids.unshift(item)
      if (change.op === 'add') ids.push(item)
      if (typeof change.max === 'number') ids.length = Math.min(ids.length, change.max)
      prefs.set(key, ids)
    }
    const ids = prefs.get(key)
    return {value: ids ? {ids} : null}
  }

  async function asset(path: string): Promise<{bytes: Buffer; type: string} | undefined> {
    if (editor === 'off') return
    const kept = assets.get(path)
    if (kept) return kept
    const res = await fetch(editor + path, {redirect: 'error', signal: AbortSignal.timeout(15_000)})
    if (!res.ok) return
    const got = {bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'application/octet-stream'}
    assets.set(path, got)
    return got
  }

  async function failed(op: Op, res: ServerResponse): Promise<boolean> {
    if (failure?.op !== op) return false
    const f = failure
    if (f.times > 0 && --f.times === 0) failure = undefined
    if (f.delayMs) await new Promise((r) => setTimeout(r, f.delayMs))
    if (f.status === undefined) return false
    res.writeHead(f.status, {'content-type': 'application/json'})
    res.end(JSON.stringify({error: {code: f.code ?? `standin_forced_${f.status}`}}))
    return true
  }

  async function control(req: IncomingMessage, path: string, reply: (v: unknown, status?: number) => void) {
    if (path === '/__standin' && req.method === 'GET') {
      return reply({dataset: STANDIN_DATASET, notebooks: typed('notebook').length, notes: typed('note').length, events: events.length, failure: failure ?? null})
    }
    if (path === '/__standin/fail' && req.method === 'DELETE') {
      failure = undefined
      return reply({failure: null})
    }
    if (path === '/__standin/fail' && req.method === 'POST') {
      const {op, status, code, delayMs, times = 1} = await body(req)
      const ops: Op[] = ['query', 'mutate', 'listen', 'prefs', 'canvas']
      if (!ops.includes(op as Op) || (status !== undefined && !(Number.isInteger(status) && (status as number) >= 400 && (status as number) < 600))
        || (delayMs !== undefined && !(Number.isInteger(delayMs) && (delayMs as number) >= 0)) || (status === undefined && delayMs === undefined) || !(Number.isInteger(times) && (times as number) >= 0)) {
        return reply({error: `POST {"op": one of ${ops.join('|')}, "status"?: 400-599, "code"?: string, "delayMs"?: ms, "times"?: n (0 = until DELETE)}`}, 400)
      }
      failure = {op: op as Op, status: status as number | undefined, code: code as string | undefined, delayMs: delayMs as number | undefined, times: times as number}
      return reply({failure})
    }
    if (path === '/__standin/edit' && req.method === 'POST') {
      const {id, set, unset} = await body(req)
      if (typeof id !== 'string' || !doc(id)) return reply({error: 'POST {"id": an existing document id, "set"?: {...}, "unset"?: [...]}'}, 404)
      return reply({document: edit(id, set as Json, unset, REMOTE_WRITER)})
    }
    reply({error: 'not a stand-in control route'}, 404)
  }

  const server = createServer(async (req, res) => {
    const reply = (value: unknown, status = 200) => {
      res.writeHead(status, {'content-type': 'application/json'})
      res.end(JSON.stringify(value))
    }
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname
      if (path === '/__standin' || path.startsWith('/__standin/')) return await control(req, path, reply)
      if (path === '/v1/embed/canvas' || path.startsWith('/assets/')) {
        if (req.method !== 'GET') return reply({error: {code: 'not_found'}}, 404)
        if (await failed('canvas', res)) return
        if (path === '/v1/embed/canvas') {
          const files = await asset(path)
          return files ? reply(JSON.parse(files.bytes.toString())) : reply({error: {code: 'standin_editor_off'}}, 404)
        }
        if (!/^\/assets\/[\w./-]+$/.test(path) || path.includes('..')) return reply({error: {code: 'not_found'}}, 404)
        const file = await asset(path)
        if (!file) return reply({error: {code: 'not_found'}}, 404)
        res.writeHead(200, {'content-type': file.type})
        return res.end(file.bytes)
      }
      const authorized = req.headers.authorization === `Bearer ${token}`
      if (path === '/v1/auth/me') return authorized ? reply({user: {email: 'standin@example.invalid'}}) : reply({error: {code: 'unauthorized'}}, 401)
      if (path.startsWith('/v1/auth/')) return reply({error: {code: 'standin_has_no_sign_in'}}, 404)
      const m = path.startsWith(BASE) ? /^\/v1\/(data\/query|data\/mutate|data\/listen|prefs)\/([\w-]+)(?:\/([\w.-]+))?$/.exec(path.slice(BASE.length)) : null
      if (!m) return reply({error: {code: 'not_found'}}, 404)
      if (!authorized) return reply({error: {code: 'unauthorized'}}, 401)
      const [, route, dataset, rest] = m
      if (dataset !== STANDIN_DATASET) return reply({error: {code: 'dataset_not_found'}}, 404)
      if (route === 'data/query' && req.method === 'GET' && rest) return (await failed('query', res)) || reply(query(rest, url.searchParams))
      if (route === 'data/mutate' && req.method === 'POST' && !rest) {
        const {mutations} = await body(req)
        if (await failed('mutate', res)) return
        if (!Array.isArray(mutations)) return reply({error: {code: 'invalid_mutations'}}, 400)
        const out = mutate(mutations as Mutation[])
        return reply(out.body, out.status)
      }
      if (route === 'data/listen' && req.method === 'GET' && !rest) {
        if (await failed('listen', res)) return
        res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-store'})
        res.write('event: welcome\ndata: {}\n\n')
        const since = Number(req.headers['last-event-id'])
        if (Number.isSafeInteger(since)) for (const f of events) if (f.eventId > since) send(res, f)
        streams.add(res)
        const ping = setInterval(() => res.write(': ping\n\n'), 15_000)
        res.on('close', () => {
          clearInterval(ping)
          streams.delete(res)
        })
        return
      }
      if (route === 'prefs' && rest && (req.method === 'GET' || req.method === 'PATCH')) {
        if (await failed('prefs', res)) return
        return reply(pref(rest, req.method === 'PATCH' ? await body(req) : undefined))
      }
      reply({error: {code: 'not_found'}}, 404)
    } catch (error) {
      if (!options.quiet) console.error('[standin]', error)
      if (!res.headersSent) reply({error: {code: 'standin_error'}}, 500)
      else res.destroy()
    }
  })
  const port = await claim(server, options.port ?? STANDIN_FIRST_PORT)
  const url = `http://127.0.0.1:${port}`
  return {
    url,
    port,
    /** Where the socket is really bound, from the kernel, not from `url`. */
    address: () => server.address() as AddressInfo,
    token,
    dataset: STANDIN_DATASET,
    events,
    get notes() {
      return typed('note')
    },
    get notebooks() {
      return typed('notebook')
    },
    async close() {
      for (const res of streams) res.end()
      await new Promise<void>((done) => {
        server.close(() => done())
        server.closeAllConnections()
      })
    },
  }
}
