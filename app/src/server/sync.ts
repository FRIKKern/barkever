import '@tanstack/react-start/server-only'
import {BarkparkError, bpFetch, bpJson, dataset} from './barkpark'
import {exactDeletes, isDelete, type Delete} from './deletes'

type Json = string | number | boolean | null | Json[] | {[key: string]: Json}
export type ServerDoc = {[key: string]: Json} & {_id: string; _type: string; _rev: string}
export type Pushed = {status: number; docs: (ServerDoc | null)[]; error?: string}
export type Manifest = Record<'note' | 'notebook', {id: string; rev: string}[]>

type Page = {documents: ServerDoc[]; hasMore: boolean; total?: number}
const TYPES = ['note', 'notebook'] as const
const syncType = (type: unknown) => TYPES.some((allowed) => allowed === type)
const nonempty = (x: unknown): x is string => typeof x === 'string' && x.length > 0
const invalidQuery = () => new BarkparkError(502, 'Barkpark returned an incomplete or invalid query result')

const isDoc = (value: unknown, type: string): value is ServerDoc => {
  const doc = value as Partial<ServerDoc> | null | undefined
  return nonempty(doc?._id) && doc._type === type && nonempty(doc._rev)
}

async function query(type: string, params: string, perspective = 'drafts'): Promise<Page> {
  if (!syncType(type)) throw new Error('Barkever sync reads only notes and notebooks.')
  const body = await bpJson<{result?: Partial<Page>} | null>(`/v1/data/query/${dataset()}/${type}?perspective=${perspective}&${params}`)
  const page = body?.result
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
  return (op === 'patch' || op === 'delete') && syncType(doc.type) && typeof doc.id === 'string' && doc.id.length > 0
}

const bare = (id: string) => id.replace(/^drafts\./, '')

async function queryIds(type: string, ids: string[], perspective = 'drafts'): Promise<ServerDoc[]> {
  const want = new Set(ids)
  const fields = perspective === 'raw' ? '&fields=_none' : ''
  const page = await query(type, `limit=1000${fields}&filter[_id][in]=${encodeURIComponent([...want].join(','))}`, perspective)
  if (page.hasMore || page.documents.some((d) => !want.has(d._id))) throw invalidQuery()
  return page.documents
}

async function rowsOf(type: string, deletes: Delete[]): Promise<Map<string, ServerDoc>> {
  const out = new Map<string, ServerDoc>()
  const ids = deletes.filter((m) => m.delete.type === type).flatMap((m) => [bare(m.delete.id), `drafts.${bare(m.delete.id)}`])
  for (let i = 0; i < ids.length; i += 200) {
    for (const d of await queryIds(type, ids.slice(i, i + 200), 'raw')) out.set(d._id, d)
  }
  return out
}

function matchesWrite(doc: unknown, mutation: SyncMutation): doc is ServerDoc {
  if ('create' in mutation) {
    const {_type, _id} = mutation.create
    return isDoc(doc, _type) && (!nonempty(_id) || bare(doc._id) === bare(_id))
  }
  if ('delete' in mutation) return isDoc(doc, mutation.delete.type) && doc._id === mutation.delete.id
  const {id, type} = mutation.patch
  return isDoc(doc, type) && bare(doc._id) === bare(id)
}

export async function mutate(mutations: unknown): Promise<Pushed> {
  if (!Array.isArray(mutations) || !mutations.every(syncMutation)) {
    return {status: 400, docs: [], error: 'Barkever sync writes only notes and notebooks.'}
  }
  const deletes = mutations.filter(isDelete)
  const rows = new Map<string, Map<string, ServerDoc>>()
  for (const type of new Set(deletes.map((m) => m.delete.type))) rows.set(type, await rowsOf(type, deletes))
  const sent = mutations.map((m) => ('delete' in m ? exactDeletes(m, rows.get(m.delete.type)!) : [m]))
  const batch = sent.flat()
  if (!batch.length) return {status: 200, docs: sent.map(() => null)}
  const res = await bpFetch(`/v1/data/mutate/${dataset()}`, {method: 'POST', body: JSON.stringify({mutations: batch})})
  const body = (await res.json().catch(() => null)) as {results?: {document?: unknown}[]; error?: {code?: unknown}} | null
  if (!res.ok) {
    const code = body?.error?.code
    return {status: res.status, docs: [], error: nonempty(code) ? code : `http ${res.status}`}
  }
  const invalidResult = () => new BarkparkError(502, 'Barkpark returned an incomplete or invalid mutation result')
  const results = body?.results
  if (!Array.isArray(results) || results.length !== batch.length) throw invalidResult()
  const written = batch.map((mutation, i) => {
    const doc = results[i]?.document
    if (!matchesWrite(doc, mutation)) throw invalidResult()
    return doc
  })
  const docs: (ServerDoc | null)[] = []
  let at = 0
  for (const ms of sent) {
    docs.push(!ms.length || isDelete(ms[0]) ? null : written[at])
    at += ms.length
  }
  return {status: res.status, docs}
}

export async function docsById(type: string, ids: string[]): Promise<ServerDoc[]> {
  const out: ServerDoc[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const want = ids.slice(i, i + 100).flatMap((id) => [id, `drafts.${id}`])
    out.push(...await queryIds(type, want))
  }
  return out
}

export async function readAll(type: string, fields = ''): Promise<ServerDoc[]> {
  const docs: ServerDoc[] = []
  for (let more = true; more; ) {
    const page = await query(type, `order=_id:asc&limit=1000&offset=${docs.length}${fields && `&fields=${fields}`}`)
    docs.push(...page.documents)
    more = page.hasMore
  }
  return docs
}

export async function manifest(): Promise<Manifest> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => (await readAll(t, '_none')).map((d) => ({id: bare(d._id), rev: d._rev}))))
  return {note, notebook}
}

export async function counts(): Promise<Record<'note' | 'notebook', number>> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => {
    const {total} = await query(t, 'limit=1&fields=_none&count=true')
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw invalidQuery()
    return total
  }))
  return {note, notebook}
}

export async function listen(since: string | null, signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = {accept: 'text/event-stream'}
  if (since && /^\d+$/.test(since)) headers['last-event-id'] = since
  const up = await bpFetch(`/v1/data/listen/${dataset()}`, {headers, signal})
  return new Response(up.body, {status: up.status, headers: {'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform'}})
}
