import {useSyncExternalStore} from 'react'
import type {Reach} from './online'

export const LOCAL_COPY = 'Local copy — not synced'
export const ACCOUNT_CHANNEL = 'barkever-account'

type Said = {replica: string | null; synced?: true}

// A tab already on the sign-in page stays there: loading it again would drop the page to return to and a sign-in under way.
const signInHere = () => {
  if (!globalThis.location || location.pathname === '/sign-in') return
  location.replace(`/sign-in?redirect=${encodeURIComponent(location.pathname + location.search)}`)
}

let mine: string | undefined
let leave: () => void = signInHere
let channel: BroadcastChannel | undefined
let copy = false
let losses = 0
let closed = false
const listeners = new Set<() => void>()
const closers = new Set<() => void>()

const changed = () => listeners.forEach((listener) => listener())

function close() {
  if (closed) return
  closed = true
  closers.forEach((closer) => closer())
  leave()
}

function settle() {
  if (!copy) return
  copy = false
  changed()
}

function hear({data}: MessageEvent<Said | null>) {
  if (data?.replica !== mine) close()
  else if (data?.synced) settle()
}

export function joinAccount(replica: string, onLeave: () => void = signInHere) {
  mine = replica
  leave = onLeave
  channel ??= new BroadcastChannel(ACCOUNT_CHANNEL)
  channel.onmessage = hear
  channel.postMessage({replica} satisfies Said)
  globalThis.addEventListener?.('offline', lostContact)
  return () => {
    globalThis.removeEventListener?.('offline', lostContact)
    channel?.close()
    channel = undefined
  }
}

export function announceSignOut() {
  channel?.postMessage({replica: null} satisfies Said)
}

export function accountMoved(replica: string | null) {
  channel?.postMessage({replica} satisfies Said)
  close()
}

export const isClosed = () => closed

export function onClose(closer: () => void) {
  closers.add(closer)
  return () => void closers.delete(closer)
}

export function lostContact() {
  losses++
  if (copy) return
  copy = true
  changed()
}

export const contactSince = () => losses

export function confirmedSince(since: number) {
  if (closed || since !== losses) return
  channel?.postMessage({replica: mine ?? null, synced: true} satisfies Said)
  settle()
}

export const isLocalCopy = () => copy

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useLocalCopy = () => useSyncExternalStore(subscribe, isLocalCopy, () => false)

const AWAY = {offline: 'Offline', unreachable: 'Can’t reach Barkpark', refused: 'No access'}

export function syncStatus(reach: Reach, pending: number | null, localCopy: boolean) {
  if (reach !== 'online') return pending ? `${AWAY[reach]} · ${pending} to sync` : AWAY[reach]
  if (localCopy) return LOCAL_COPY
  return pending === null ? 'Syncing' : pending ? `Syncing ${pending}` : 'Synced'
}
