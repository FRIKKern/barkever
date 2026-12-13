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

export async function forgetOwner() {
  announceSignOut()
  localStorage.removeItem(KEY)
  for (const key of (await globalThis.caches?.keys()) ?? []) if (key.startsWith('barkever-')) await (await caches.open(key)).delete('/', {ignoreSearch: true})
}
