import {useSyncExternalStore} from 'react'
import {dayKey} from '../lib/today'
import {when} from '../lib/when'

export const CHECK_MS = 60_000
const PAST_MIDNIGHT_MS = 50

type Events = {addEventListener: (type: string, fn: () => void) => void; removeEventListener: (type: string, fn: () => void) => void}
export type ClockEnv = {now: () => number; set: (fn: () => void, ms: number) => unknown; clear: (timer: unknown) => void; win?: Events; doc?: Events & {visibilityState?: string}}
export type DayClock = {subscribe: (fn: () => void) => () => void; get: () => string}

const keyAt = (ms: number) => dayKey(new Date(ms))

function untilMidnight(ms: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - ms
}

export function dayClock(env: ClockEnv): DayClock {
  const listeners = new Set<() => void>()
  let key = keyAt(env.now())
  let timer: unknown = null

  const check = () => {
    const now = keyAt(env.now())
    if (now === key) return
    key = now
    for (const fn of [...listeners]) fn()
  }
  const arm = () => {
    if (!listeners.size || timer !== null) return
    const mine = env.set(() => {
      if (timer !== mine) return
      timer = null
      check()
      arm()
    }, Math.min(untilMidnight(env.now()) + PAST_MIDNIGHT_MS, CHECK_MS))
    timer = mine
  }
  const disarm = () => {
    if (timer !== null) env.clear(timer)
    timer = null
  }
  const back = () => {
    disarm()
    check()
    arm()
  }
  const shown = () => env.doc?.visibilityState !== 'hidden' && back()

  return {
    subscribe(fn) {
      if (!listeners.size) {
        key = keyAt(env.now())
        env.win?.addEventListener('focus', back)
        env.doc?.addEventListener('visibilitychange', shown)
      }
      listeners.add(fn)
      arm()
      return () => {
        if (!listeners.delete(fn) || listeners.size) return
        disarm()
        env.win?.removeEventListener('focus', back)
        env.doc?.removeEventListener('visibilitychange', shown)
      }
    },
    get: () => key,
  }
}

const realEnv = (): ClockEnv => ({
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  win: typeof window === 'undefined' ? undefined : window,
  doc: typeof document === 'undefined' ? undefined : document,
})

let shared: DayClock | null = null
const clock = () => (shared ??= dayClock(realEnv()))

export function swapDayClock(c: DayClock): () => void {
  const was = shared
  shared = c
  return () => void (shared = was)
}

const subscribe = (fn: () => void) => clock().subscribe(fn)
const get = () => clock().get()

export const useDay = (): string => useSyncExternalStore(subscribe, get, get)

export function When({at}: {at: string}) {
  useDay()
  return when(at)
}
