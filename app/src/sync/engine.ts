import {onChange} from '../replica/bus'
import {db, replicaKey} from '../replica/db'
import type {DocType} from '../replica/note'
import {check, refetch} from './check'
import {openFeed} from './feed'
import {push} from './push'
import {openStream} from './stream'

const CHECK_EVERY_MS = 10 * 60_000
const RETRY_MS = 2000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const online = () => (navigator.onLine ? Promise.resolve() : new Promise((r) => window.addEventListener('online', r, {once: true})))

let started = false

export function startSync() {
  if (started || typeof navigator === 'undefined' || !navigator.locks) return
  started = true
  void hold()
}

async function hold(): Promise<never> {
  for (;;) {
    const lost = new AbortController()
    try {
      await db()
      await navigator.locks.request(`${replicaKey()}-sync`, {ifAvailable: true}, (lock) => lock && forever(lost.signal))
    } catch (e) {
      console.warn('sync lock lost', e)
    } finally {
      lost.abort()
    }
    await sleep(RETRY_MS)
  }
}

async function forever(lost: AbortSignal): Promise<void> {
  for (;;) {
    await online()
    if (lost.aborted) return
    await session(lost).catch((e) => console.warn('sync session', e))
    await sleep(RETRY_MS)
  }
}

function lane(alive: () => boolean) {
  let chain = Promise.resolve()
  const queued = new Set<string>()
  const run = (key: string, job: () => Promise<void>, delay = 0) => {
    if (queued.has(key)) return
    queued.add(key)
    setTimeout(() => {
      chain = chain
        .then(() => {
          queued.delete(key)
          return alive() ? job() : undefined
        })
        .catch((e) => {
          if (!alive()) return
          console.warn(`sync ${key}`, e)
          run(key, job, RETRY_MS)
        })
    }, delay)
  }
  return {run, drained: () => chain}
}

async function session(lost: AbortSignal) {
  const active = new AbortController()
  const {signal} = active
  let answered = false
  let live = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const suspects = {note: new Set<string>(), notebook: new Set<string>()}
  const {run, drained} = lane(() => !signal.aborted)
  const refetchSuspects = async () => {
    const all: [string, DocType][] = []
    for (const type of ['note', 'notebook'] as const) {
      for (const id of suspects[type]) all.push([id, type])
      suspects[type].clear()
    }
    try {
      await refetch(all, signal)
    } catch (e) {
      for (const [id, type] of all) suspects[type].add(id)
      throw e
    }
  }
  const pushing = async () => {
    const wait = await push(signal)
    clearTimeout(retry)
    if (wait !== undefined && !signal.aborted) retry = setTimeout(() => run('push', pushing), wait)
  }
  const feed = await openFeed((type, id) => {
    suspects[type].add(id)
    if (live) run('refetch', refetchSuspects, 500)
  })
  if (!navigator.onLine || lost.aborted) {
    feed.close()
    return
  }
  const stream = openStream(feed.since, feed.onFrame)
  const stop = () => stream.close()
  window.addEventListener('offline', stop)
  lost.addEventListener('abort', stop)
  const offLocal = onChange((c) => (c.kind === 'local' || c.queued) && answered && run('push', pushing))
  const timer = setInterval(() => run('check', () => check({onlyIfCountsDiffer: true, signal})), CHECK_EVERY_MS)
  try {
    if (!(await stream.opened)) return
    answered = true
    run('push', pushing)
    if (!(await stream.caughtUp)) return
    await feed.drained()
    feed.caughtUp()
    live = true
    run('catch-up', async () => {
      await check({signal})
      await pushing()
    })
    if (suspects.note.size || suspects.notebook.size) run('refetch', refetchSuspects, 500)
    await stream.closed
  } finally {
    active.abort()
    feed.close()
    clearTimeout(retry)
    window.removeEventListener('offline', stop)
    lost.removeEventListener('abort', stop)
    offLocal()
    clearInterval(timer)
    stream.close()
    await drained()
  }
}
