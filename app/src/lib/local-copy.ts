import {useSyncExternalStore} from 'react'
import {offlineSession} from './offline-session.ts'
import type {Reach} from './online'

export const LOCAL_COPY = 'Local copy — not synced'

let verified = false
let channel: BroadcastChannel | undefined
const listeners = new Set<() => void>()
const checkRequests = new Set<() => void>()

export const isLocalCopy = () => !verified && typeof document !== 'undefined' && !!document.querySelector(`meta[name="${offlineSession.localCopy}"][content="1"]`)

function verifiedHere() {
  if (!isLocalCopy()) return
  verified = true
  listeners.forEach((listener) => listener())
}

export function connectCopyChecks(replica: string) {
  if (channel) return
  channel = new BroadcastChannel(`${replica}-copy-checks`)
  channel.onmessage = ({data}) => {
    if (data === 'verified') verifiedHere()
    if (data === 'check') checkRequests.forEach((request) => request())
  }
  if (isLocalCopy()) channel.postMessage('check')
}

export function onCopyCheckRequest(request: () => void) {
  checkRequests.add(request)
  return () => checkRequests.delete(request)
}

export function confirmCopyCheck() {
  verifiedHere()
  channel?.postMessage('verified')
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useLocalCopy = () => useSyncExternalStore(subscribe, isLocalCopy, () => false)

const AWAY = {offline: 'Offline', unreachable: 'Can’t reach Barkpark'}

export function syncStatus(reach: Reach, pending: number | null, localCopy: boolean) {
  if (localCopy) return LOCAL_COPY
  if (reach !== 'online') return pending ? `${AWAY[reach]} · ${pending} to sync` : AWAY[reach]
  return pending === null ? 'Syncing' : pending ? `Syncing ${pending}` : 'Synced'
}
