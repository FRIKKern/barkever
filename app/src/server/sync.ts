import '@tanstack/react-start/server-only'
import {bpFetch, bpJson, dataset} from './barkpark'
import {exactDeletes, isDelete, type Delete} from './deletes'

type Json = string | number | boolean | null | Json[] | {[key: string]: Json}
export type ServerDoc = {[key: string]: Json} & {_id: string; _type: string; _rev: string}
export type Pushed = {status: number; docs: (ServerDoc | null)[]; error?: string}
export type Manifest = Record<'note' | 'notebook', {id: string; rev: string}[]>

type Page = {result: {documents: ServerDoc[]; hasMore: boolean; total?: number}}
const TYPES = ['note', 'notebook'] as const
const syncType = (type: unknown) => TYPES.some((allowed) => allowed === type)

function query(type: string, params: string, signal?: AbortSignal, perspective = 'drafts'): Promise<Page> {
  if (!syncType(type)) throw new Error('Barkever sync reads only notes and notebooks.')
  return bpJson<Page>(`/v1/data/query/${dataset()}/${type}?perspective=${perspective}&${params}`, 'GET', undefined, signal)
}

function syncMutation(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false
  const entries = Object.entries(input)
  if (entries.length !== 1) return false
  const [[op, doc]] = entries
  if (!doc || typeof doc !== 'object') return false
  if (op === 'create') return syncType(doc._type)
  return (op === 'patch' || op === 'delete') && syncType(doc.type) && typeof doc.id === 'string' && doc.id.length > 0
}

const bare = (id: string) => id.replace(/^drafts\./, '')

async function lookup(type: string, ids: string[], signal?: AbortSignal, perspective: 'drafts' | 'raw' = 'drafts'): Promise<ServerDoc[]> {
  const fields = perspective === 'raw' ? '&fields=_none' : ''
  const params = `limit=1000${fields}&filter[_id][in]=${encodeURIComponent(ids.join(','))}`
  const result = (await query(type, params, signal, perspective))?.result
  const invalid = () => new Error('Barkpark returned an invalid lookup reply')
  if (result?.hasMore !== false || !Array.isArray(result.documents)) throw invalid()
  const remaining = new Set(ids)
  for (const row of result.documents) {
    if (!row || row._type !== type || typeof row._id !== 'string' || !bare(row._id) || !remaining.delete(row._id)
      || typeof row._rev !== 'string' || !row._rev) throw invalid()
  }
  return result.documents
}

async function rowsOf(deletes: Delete[], signal?: AbortSignal): Promise<Map<string, ServerDoc>> {
  const out = new Map<string, ServerDoc>()
  for (const type of new Set(deletes.map((m) => m.delete.type))) {
    const ids = deletes.filter((m) => m.delete.type === type).flatMap((m) => [bare(m.delete.id), `drafts.${bare(m.delete.id)}`])
    for (let i = 0; i < ids.length; i += 200) {
      const docs = await lookup(type, ids.slice(i, i + 200), signal, 'raw')
      for (const d of docs) out.set(d._id, d)
    }
  }
  return out
}

export async function mutate(mutations: unknown, signal?: AbortSignal): Promise<Pushed> {
  if (!Array.isArray(mutations) || !mutations.every(syncMutation)) {
    return {status: 400, docs: [], error: 'Barkever sync writes only notes and notebooks.'}
  }
  const rows = await rowsOf(mutations.filter(isDelete), signal)
  const sent = mutations.map((m) => (isDelete(m) ? exactDeletes(m, rows) : [m]))
  const batch = sent.flat()
  if (!batch.length) return {status: 200, docs: sent.map(() => null)}
  const res = await bpFetch(`/v1/data/mutate/${dataset()}`, {method: 'POST', body: JSON.stringify({mutations: batch}), signal})
  const body = await res.json().catch(() => null)
  signal?.throwIfAborted()
  if (!res.ok) return {status: res.status, docs: [], error: body?.error?.code ?? `http ${res.status}`}
  const results = body?.results as {id?: string; operation?: string; document?: ServerDoc}[] | undefined
  const invalid = () => new Error('Barkpark returned an invalid mutation reply')
  if (!Array.isArray(results) || results.length !== batch.length) throw invalid()
  if (batch.some((m, i) => isDelete(m) && (results[i]?.id !== m.delete.id || results[i].operation !== 'delete'))) throw invalid()
  const docs: (ServerDoc | null)[] = []
  let at = 0
  for (const ms of sent) {
    const doc = !ms.length || isDelete(ms[0]) ? null : results[at]?.document
    if (doc === undefined) throw invalid()
    docs.push(doc)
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
    const page = await query(type, `order=_id:asc&limit=1000&offset=${docs.length}${fields && `&fields=${fields}`}`, signal)
    docs.push(...page.result.documents)
    more = page.result.hasMore && page.result.documents.length > 0
  }
  return docs
}

export async function manifest(signal?: AbortSignal): Promise<Manifest> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => (await readAll(t, '_none', signal)).map((d) => ({id: bare(d._id), rev: d._rev}))))
  return {note, notebook}
}

export async function counts(signal?: AbortSignal): Promise<Record<'note' | 'notebook', number>> {
  const [note, notebook] = await Promise.all(TYPES.map(async (t) => (await query(t, 'limit=1&fields=_none&count=true', signal)).result.total ?? 0))
  return {note, notebook}
}

export async function listen(since: string | null, signal: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = {accept: 'text/event-stream'}
  if (since && /^\d+$/.test(since)) headers['last-event-id'] = since
  const up = await bpFetch(`/v1/data/listen/${dataset()}`, {headers, signal})
  return new Response(up.body, {status: up.status, headers: {'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform'}})
}
