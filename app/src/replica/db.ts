import {openDB, type DBSchema, type IDBPDatabase} from 'idb'
import type {NoteDoc, NotebookDoc, Row} from './note'
import {STARS} from './stars.ts'

export type LocalNote = NoteDoc & {_gen?: number}
export type Failure = {n: number; retryAt: number; why: string}
export type Entry = {id: string; base: NoteDoc | null; v: number; at: number; home?: NoteDoc['notebook']; delete?: true; sent?: NoteDoc[]; failed?: Failure}

interface Replica extends DBSchema {
  notes: {key: string; value: LocalNote}
  notebooks: {key: string; value: NotebookDoc}
  rows: {key: string; value: Row}
  outbox: {key: string; value: Entry}
  meta: {key: string; value: unknown}
}

type DB = IDBPDatabase<Replica>

let name: string | undefined
let named: (n: string) => void
const naming = new Promise<string>((r) => (named = r))
let opened: Promise<DB> | undefined

export function nameReplica(n: string) {
  if (name && name !== n) throw new Error('the replica is already open for someone else; reload')
  name = n
  named(n)
}

export function replicaKey(): string {
  if (!name) throw new Error('the replica has no owner yet')
  return name
}

let device: string | undefined

export function deviceId(): string {
  if (device) return device
  const key = `${replicaKey()}-device`
  try {
    device = localStorage.getItem(key) ?? undefined
  } catch {}
  device ??= crypto.randomUUID()
  try {
    localStorage.setItem(key, device)
  } catch {}
  return device
}

export const db = () =>
  (opened ??= naming
    .then((n) =>
      openDB<Replica>(n, 1, {
        upgrade(d) {
          d.createObjectStore('notes', {keyPath: '_id'})
          d.createObjectStore('notebooks', {keyPath: '_id'})
          d.createObjectStore('rows', {keyPath: 'id'})
          d.createObjectStore('outbox', {keyPath: 'id'})
          d.createObjectStore('meta')
        },
        blocking(_v, _n, e) {
          ;(e.target as IDBDatabase).close()
        },
      }),
    )
    .catch((e) => {
      opened = undefined
      throw e
    }))

export async function forgetReplica(): Promise<void> {
  if (!name) return
  if (opened) await opened.then((d) => d.close(), () => undefined)
  await new Promise<void>((done) => {
    const r = indexedDB.deleteDatabase(name!)
    r.onsuccess = r.onerror = r.onblocked = () => done()
  })
}

// Whether the browser lists this tab's replica database right now. null when it can't tell: no
// replica named in this tab, or no database listing in this browser.
export async function replicaListed(): Promise<boolean | null> {
  if (!name || typeof indexedDB?.databases !== 'function') return null
  return (await indexedDB.databases()).some((d) => d.name === name)
}

// Whether a replica this tab may not have opened holds a note change or a star Barkpark doesn't have. Throws when it
// can't be read. Never creates one: another tab may delete it at any moment, and opening a deleted name would leave an
// empty database without stores, so an upgrade from version 0 is aborted. Never holds up a delete, and lets go on `signal`.
export async function replicaOwes(replica: string, signal: AbortSignal): Promise<boolean> {
  if (typeof indexedDB.databases === 'function' && !(await indexedDB.databases()).some((d) => d.name === replica)) return false
  signal.throwIfAborted()
  let gone = false
  let d: DB | undefined
  const letGo = () => d?.close()
  signal.addEventListener('abort', letGo)
  try {
    d = await openDB<Replica>(replica, undefined, {
      upgrade(_d, from, _to, tx) {
        if (from !== 0) return
        gone = true
        tx.done.catch(() => undefined)
        tx.abort()
      },
      blocking(_v, next, e) {
        if (next === null) gone = true
        ;(e.target as IDBDatabase).close()
      },
    })
    signal.throwIfAborted()
    const stores = d.objectStoreNames
    if (stores.contains('outbox') && (await d.count('outbox')) > 0) return true
    return stores.contains('meta') && Object.keys((await d.get('meta', STARS)) ?? {}).length > 0
  } catch (e) {
    if (gone) return false
    throw e
  } finally {
    signal.removeEventListener('abort', letGo)
    d?.close()
  }
}

export const NOTE_STORES = ['notes', 'rows', 'outbox'] as const

export function stored(note: LocalNote): NoteDoc {
  const {_gen, ...rest} = note
  return rest
}
