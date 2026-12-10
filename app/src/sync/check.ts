import {casOn, knownRevs, settle} from '../replica/settle'
import {notify} from '../replica/bus'
import {fromServer, type Doc, type DocType} from '../replica/note'
import {withSyncDeadline} from './deadline'
import {notArraysAsNoInlines, validDocumentFields} from './document-fields'
import {pullCounts, pullDocs, pullManifest} from './remote'

const TYPES: DocType[] = ['notebook', 'note']

const synced = (known: Map<string, string | undefined>) => [...known.values()].filter((rev) => rev !== undefined).length

async function settleFresh(type: DocType, ids: string[], applied: Set<string>, parent?: AbortSignal): Promise<void> {
  if (!ids.length) return
  const known = await knownRevs(type)
  const requested = new Set(ids)
  const rows = await withSyncDeadline(parent, (signal) => pullDocs({data: {type, ids}, signal}))
  if (!Array.isArray(rows)) throw new Error('Barkpark returned unexpected documents')
  const docs = new Map<string, Doc>()
  for (const row of rows) {
    const raw = notArraysAsNoInlines(row)
    const doc = fromServer(raw)
    if (doc._type !== type || !doc._rev || !requested.has(doc._id) || docs.has(doc._id) || !validDocumentFields(raw, type)) {
      throw new Error('Barkpark returned unexpected documents')
    }
    docs.set(doc._id, doc)
  }
  for (const id of ids) if ((await settle(type, id, docs.get(id) ?? null, casOn(known.get(id)), false)) === 'apply') applied.add(id)
}

export async function refetch(wanted: Iterable<readonly [string, DocType]>, signal?: AbortSignal): Promise<void> {
  const byType = {notebook: new Set<string>(), note: new Set<string>()}
  for (const [id, type] of wanted) byType[type].add(id)
  const applied = new Set<string>()
  try {
    for (const type of TYPES) await settleFresh(type, [...byType[type]], applied, signal)
  } finally {
    if (applied.size) notify({kind: 'remote', ids: [...applied]})
  }
}

export async function check({onlyIfCountsDiffer = false, signal}: {onlyIfCountsDiffer?: boolean; signal?: AbortSignal} = {}): Promise<void> {
  if (onlyIfCountsDiffer) {
    const counts = await withSyncDeadline(signal, (signal) => pullCounts({signal}))
    const local = await Promise.all(TYPES.map(async (t) => synced(await knownRevs(t)) === counts[t]))
    if (local.every(Boolean)) return
  }
  const manifest = await withSyncDeadline(signal, (signal) => pullManifest({signal}))
  const wanted: [string, DocType][] = []
  for (const type of TYPES) {
    const known = await knownRevs(type)
    const server = new Map(manifest[type].map((x) => [x.id, x.rev]))
    for (const [id, rev] of server) if (known.get(id) !== rev) wanted.push([id, type])
    for (const [id, rev] of known) if (rev !== undefined && !server.has(id)) wanted.push([id, type])
  }
  await refetch(wanted, signal)
}
