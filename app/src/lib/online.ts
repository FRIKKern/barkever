import {useSyncExternalStore} from 'react'
import {lostContact} from './local-copy.ts'

export type Answer = boolean | 'refused'
export type Reach = 'online' | 'offline' | 'unreachable' | 'refused'

export const ANSWERED = 'barkpark-answered'

let answered: Answer = true
let answers = 0
const listeners = new Set<() => void>()
let tabs: BroadcastChannel | undefined

const isAnswer = (x: unknown): x is Answer => typeof x === 'boolean' || x === 'refused'

function hear(ok: Answer) {
  if (ok !== true) lostContact()
  if (ok !== answered) {
    answered = ok
    listeners.forEach((l) => l())
  }
  if (ok !== true) return
  answers++
  dispatchEvent(new Event(ANSWERED))
}

function otherTabs() {
  if (!tabs) {
    tabs = new BroadcastChannel('barkever-reach')
    tabs.onmessage = (e: MessageEvent<unknown>) => isAnswer(e.data) && hear(e.data)
  }
  return tabs
}

export function reached(ok: Answer) {
  hear(ok)
  otherTabs().postMessage(ok)
}

export const answersHeard = () => (otherTabs(), answers)

const subscribe = (l: () => void) => {
  otherTabs()
  window.addEventListener('online', l)
  window.addEventListener('offline', l)
  listeners.add(l)
  return () => {
    window.removeEventListener('online', l)
    window.removeEventListener('offline', l)
    listeners.delete(l)
  }
}

const now = (): Reach => (!navigator.onLine ? 'offline' : answered === true ? 'online' : answered === 'refused' ? 'refused' : 'unreachable')

export const useReach = () => useSyncExternalStore(subscribe, now, (): Reach => 'online')
