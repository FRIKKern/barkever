import {accountMoved} from '../lib/local-copy'
import type {Moved} from '../server/session'
import {replicaKey} from '../replica/db'
import {casOn, knownRevs, settle} from '../replica/settle'
import {notify} from '../replica/bus'
import {type Doc, type DocType} from '../replica/note'
import {withSyncDeadline} from './deadline'
import {readServerDoc} from './document-fields'
import {pullCounts, pullDocs, pullManifest} from './remote'

const TYPES: DocType[] = ['notebook', 'note']

// One pull asks for at most this many documents. Each pull has its own deadline and lands before the next starts, so a
// first sync of thousands of notes on a slow Barkpark keeps what it got and goes on from there on a retry. It never
// asks for everything in one pull that runs out of time every attempt and leaves the replica empty.
export const PULL_BATCH = 200

function elsewhere(replica: string | null): never {
  accountMoved(replica)
  throw new Error('Barkpark answered for another account')
}

const isMoved = (reply: unknown): reply is Moved => !!reply && typeof reply === 'object' && 'moved' in reply

export function forThisAccount<T>(reply: T | Moved): T {
  if (isMoved(reply)) elsewhere(reply.moved)
  return reply as T
}

const synced = (known: Map<string, string | undefined>) => [...known.values()].filter((rev) => rev !== undefined).length

async function settleFresh(type: DocType, ids: string[], applied: Set<string>, parent?: AbortSignal): Promise<void> {
  for (let i = 0; i < ids.length; i += PULL_BATCH) await settleBatch(type, ids.slice(i, i + PULL_BATCH), applied, parent)
}

async function settleBatch(type: DocType, ids: string[], applied: Set<string>, parent?: AbortSignal): Promise<void> {
  if (!ids.length) return
  parent?.throwIfAborted()
  const known = await knownRevs(type)
  const requested = new Set(ids)
  const rows = forThisAccount(await withSyncDeadline(parent, (signal) => pullDocs({data: {type, ids, replica: replicaKey()}, signal})))
  if (!Array.isArray(rows)) throw new Error('Barkpark returned unexpected documents')
  const docs = new Map<string, Doc>()
  for (const row of rows) {
    const doc = readServerDoc(row)
    if (doc._type !== type || !doc._rev || !requested.has(doc._id) || docs.has(doc._id)) {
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
  if (manifest.replica !== replicaKey()) elsewhere(manifest.replica)
  const wanted: [string, DocType][] = []
  for (const type of TYPES) {
    const known = await knownRevs(type)
    const server = new Map(manifest[type].map((x) => [x.id, x.rev]))
    for (const [id, rev] of server) if (known.get(id) !== rev) wanted.push([id, type])
    for (const [id, rev] of known) if (rev !== undefined && !server.has(id)) wanted.push([id, type])
  }
  await refetch(wanted, signal)
}
