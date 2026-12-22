import '@tanstack/react-start/server-only'
import {BarkparkError, bpFetch, bpJson, dataset} from './barkpark'
import {exactDeletes, isDelete, type Delete} from './deletes'
import {movedFrom} from './session'

type Json = string | number | boolean | null | Json[] | {[key: string]: Json}
export type ServerDoc = {[key: string]: Json} & {_id: string; _type: string; _rev: string}
export type Pushed = {status: number; docs: (ServerDoc | null)[]; error?: string; refused?: true}
export type Manifest = Record<'note' | 'notebook', {id: string; rev: string}[]>

type Page = {documents: ServerDoc[]; hasMore: boolean; total?: number}
const TYPES = ['note', 'notebook'] as const
const syncType = (type: unknown) => TYPES.some((allowed) => allowed === type)
const nonempty = (x: unknown): x is string => typeof x === 'string' && x.length > 0
const bare = (id: string) => id.replace(/^drafts\./, '')
const PATCH_KEYS = new Set(['id', 'type', 'set', 'unset', 'ifRevisionID'])
const plainFields = (keys: unknown) => Array.isArray(keys) && keys.every((k) => typeof k === 'string' && /^[a-z]\w*$/i.test(k))
const plainObject = (x: unknown): x is object => !!x && typeof x === 'object' && !Array.isArray(x)

function emittedPatch(patch: Record<string, unknown>): boolean {
  const {set, unset, ifRevisionID} = patch
  return Object.keys(patch).every((k) => PATCH_KEYS.has(k))
    && (set === undefined || (plainObject(set) && plainFields(Object.keys(set))))
    && (unset === undefined || plainFields(unset))
    && (ifRevisionID === undefined || typeof ifRevisionID === 'string')
}
const invalidQuery = () => new BarkparkError(502, 'Barkpark returned an incomplete or invalid query result')

const isDoc = (value: unknown, type: string): value is ServerDoc => {
  const doc = value as Partial<ServerDoc> | null | undefined
  return nonempty(doc?._id) && !!bare(doc._id) && doc._type === type && nonempty(doc._rev)
}

async function query(type: string, params: string, signal?: AbortSignal, perspective = 'drafts'): Promise<Partial<Page> | undefined> {
  if (!syncType(type)) throw new Error('Barkever sync reads only notes and notebooks.')
  const body = await bpJson<{result?: Partial<Page>} | null>(`/v1/data/query/${dataset()}/${type}?perspective=${perspective}&${params}`, 'GET', undefined, signal)
  return body?.result
}

async function readPage(type: string, params: string, signal?: AbortSignal): Promise<Page> {
  const page = await query(type, params, signal)
  if (!Array.isArray(page?.documents) || typeof page.hasMore !== 'boolean' || (page.hasMore && !page.documents.length)
    || !page.documents.every((d) => isDoc(d, type))) throw invalidQuery()
  return {documents: page.documents, hasMore: page.hasMore, total: page.total}
}

type SyncMutation = {create: {_type: string; _id?: unknown}} | {patch: {id: string; type: string}} | Delete

function syncMutation(input: unknown): input is SyncMutation {
  if (!input || typeof input !== 'object') return false
  const entries = Object.entries(input)
  if (entries.length !== 1) return false
  const [[op, doc]] = entries
  if (!doc || typeof doc !== 'object') return false
  if (op === 'create') return syncType(doc._type)
  if (op === 'delete') return isDelete(input) && syncType(input.delete.type)
  return op === 'patch' && syncType(doc.type) && nonempty(doc.id) && emittedPatch(doc)
}

async function lookup(type: string, ids: string[], signal?: AbortSignal, perspective: 'drafts' | 'raw' = 'drafts'): Promise<ServerDoc[]> {
  const remaining = new Set(ids)
  const fields = perspective === 'raw' ? '&fields=_none' : ''
  const params = `limit=1000${fields}&filter[_id][in]=${encodeURIComponent([...remaining].join(','))}`
  const result = await query(type, params, signal, perspective)
  if (result?.hasMore !== false || !Array.isArray(result.documents) || !result.documents.every((row) => isDoc(row, type) && remaining.delete(row._id))) {
    throw new BarkparkError(502, 'Barkpark returned an invalid lookup reply')
  }
  return result.documents
}

async function rowsOf(type: string, deletes: Delete[], signal?: AbortSignal): Promise<Map<string, ServerDoc>> {
  const out = new Map<string, ServerDoc>()
  const ids = deletes.filter((m) => m.delete.type === type).flatMap((m) => [bare(m.delete.id), `drafts.${bare(m.delete.id)}`])
  for (let i = 0; i < ids.length; i += 200) {
    for (const d of await lookup(type, ids.slice(i, i + 200), signal, 'raw')) out.set(d._id, d)
  }
  return out
}

function matchesWrite(doc: unknown, mutation: Exclude<SyncMutation, Delete>): doc is ServerDoc {
  if ('create' in mutation) {
    const {_type, _id} = mutation.create
    return isDoc(doc, _type) && (!nonempty(_id) || bare(doc._id) === bare(_id))
  }
  const {id, type} = mutation.patch
  return isDoc(doc, type) && bare(doc._id) === bare(id)
}

export async function mutate(mutations: unknown, signal?: AbortSignal): Promise<Pushed> {
  if (!Array.isArray(mutations) || !mutations.every(syncMutation)) {
    return {status: 400, docs: [], error: 'Barkever sync writes only notes and notebooks.', refused: true}
  }
  const deletes = mutations.filter(isDelete)
  const rows = new Map<string, Map<string, ServerDoc>>()
  for (const type of new Set(deletes.map((m) => m.delete.type))) rows.set(type, await rowsOf(type, deletes, signal))
  const sent = mutations.map((m) => ('delete' in m ? exactDeletes(m, rows.get(m.delete.type)!) : [m]))
  const batch = sent.flat()
  if (!batch.length) return {status: 200, docs: sent.map(() => null)}
  const res = await bpFetch(`/v1/data/mutate/${dataset()}`, {method: 'POST', body: JSON.stringify({mutations: batch}), signal})
  const body = (await res.json().catch(() => null)) as {results?: {id?: unknown; operation?: unknown; document?: unknown}[]; error?: {code?: unknown}} | null
  signal?.throwIfAborted()
  if (!res.ok) {
    const code = body?.error?.code
    return {status: res.status, docs: [], error: nonempty(code) ? code : `http ${res.status}`}
  }
  const invalidResult = () => new BarkparkError(502, 'Barkpark returned an invalid mutation reply')
  const results = body?.results
  if (!Array.isArray(results) || results.length !== batch.length) throw invalidResult()
  const written = batch.map((mutation, i) => {
    const receipt = results[i]
    const doc = receipt?.document
    if ('delete' in mutation) {
      const {id, type} = mutation.delete
      if (receipt?.id !== id || receipt.operation !== 'delete' || (doc != null && (!isDoc(doc, type) || doc._id !== id))) throw invalidResult()
      return null
    }
    if (!matchesWrite(doc, mutation)) throw invalidResult()
    return doc
  })
  const docs: (ServerDoc | null)[] = []
  let at = 0
  for (const ms of sent) {
    docs.push(ms.length ? written[at] : null)
    at += ms.length
  }
  return {status: res.status, docs}
}

export async function docsById(type: string, ids: string[], signal?: AbortSignal): Promise<ServerDoc[]> {
  const out: ServerDoc[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const want = ids.slice(i, i + 100).flatMap((id) => [id, `drafts.${id}`])
    out.push(...await lookup(type, want, signal))
  }
  return out
}

export async function readAll(type: string, fields = '', signal?: AbortSignal): Promise<ServerDoc[]> {
  const docs: ServerDoc[] = []
  for (let more = true; more; ) {
    const page = await readPage(type, `order=_id:asc&limit=1000&offset=${docs.length}${fields && `&fields=${fields}`}`, signal)
    docs.push(...page.documents)
    more = page.hasMore
  }
  return docs
}

export async function manifest(signal?: AbortSignal): Promise<Manifest> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => (await readAll(t, '_none', signal)).map((d) => ({id: bare(d._id), rev: d._rev}))))
  return {note, notebook}
}

export async function counts(signal?: AbortSignal): Promise<Record<'note' | 'notebook', number>> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => {
    const {total} = await readPage(t, 'limit=1&fields=_none&count=true', signal)
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw invalidQuery()
    return total
  }))
  return {note, notebook}
}

const STREAM_HEADERS = {'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform'}

export async function listen(since: string | null, replica: string | null, signal: AbortSignal): Promise<Response> {
  const moved = await movedFrom(replica)
  if (moved) return new Response(`event: moved\ndata: ${JSON.stringify(moved)}\n\n`, {headers: STREAM_HEADERS})
  const headers: Record<string, string> = {accept: 'text/event-stream'}
  if (since && /^\d+$/.test(since)) headers['last-event-id'] = since
  const up = await bpFetch(`/v1/data/listen/${dataset()}`, {headers, signal})
  if (up.status === 403 || up.status === 404) {
    void up.body?.cancel()
    return new Response('event: refused\ndata: {}\n\n', {headers: STREAM_HEADERS})
  }
  return new Response(up.body, {status: up.status, headers: STREAM_HEADERS})
}
