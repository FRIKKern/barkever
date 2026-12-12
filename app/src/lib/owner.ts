import type {Me} from '../server/session'
import {nameReplica} from '../replica/db'
import {connectCopyChecks, isLocalCopy} from './local-copy'
import {keepPage} from './offline'
import {offlineSession} from './offline-session'

const KEY = 'barkever-owner'
export function openReplica({email, replica}: NonNullable<Me>) {
  nameReplica(replica)
  localStorage.setItem(KEY, JSON.stringify({email, replica}))
  connectCopyChecks(replica)
  if (!isLocalCopy()) void keepPage()
}

export async function forgetOwner() {
  localStorage.removeItem(KEY)
  const sw = navigator.serviceWorker
  sw?.controller?.postMessage('forget')
  for (const key of (await globalThis.caches?.keys()) ?? []) {
    if (key.startsWith(offlineSession.cachePrefix)) await caches.delete(key)
    else if (key.startsWith('barkever-')) await (await caches.open(key)).delete('/')
  }
}
