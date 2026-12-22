import type {Me} from '../server/session'
import {nameReplica} from '../replica/db'
import {announceSignOut, joinAccount} from './local-copy'
import {keepEditorFiles} from './offline'

const KEY = 'barkever-owner'

export function openReplica({email, replica}: NonNullable<Me>) {
  nameReplica(replica)
  localStorage.setItem(KEY, JSON.stringify({email, replica}))
  joinAccount(replica)
  void keepEditorFiles()
}

export const ownerKept = () => localStorage.getItem(KEY) !== null

// The replica of the last account on this device, or undefined when no account was kept. Throws on an entry it can't read,
// without quoting it.
export function keptReplica(): string | undefined {
  const kept = localStorage.getItem(KEY)
  if (kept === null) return undefined
  let replica: unknown
  try {
    replica = (JSON.parse(kept) as {replica?: unknown}).replica
  } catch {}
  if (typeof replica !== 'string' || !replica) throw new Error('the owner entry names no replica')
  return replica
}

export async function forgetOwner() {
  announceSignOut()
  localStorage.removeItem(KEY)
  for (const key of (await globalThis.caches?.keys()) ?? []) if (key.startsWith('barkever-')) await (await caches.open(key)).delete('/', {ignoreSearch: true})
}
