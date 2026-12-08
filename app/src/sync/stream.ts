import {reached} from '../lib/online'
import type {ServerDoc} from '../server/sync'
import {validEventId} from './cursor'

export type Frame = {eventId: number; mutation: string; type: string; documentId: string; rev: string; previousRev: string | null; result: ServerDoc}
type CloseReason = 'closed' | 'frame'
type Stream = {opened: Promise<boolean>; caughtUp: Promise<boolean>; closed: Promise<CloseReason>; close: () => void}

const QUIET_MS = 1000

export function openStream(since: number | null, onFrame: (f: Frame) => void | Promise<void>): Stream {
  const es = new EventSource(since === null ? '/api/listen' : `/api/listen?since=${since}`)
  let welcomed = false
  let ended = false
  let last = performance.now()
  let finish!: (reason: CloseReason) => void
  let welcome!: (ok: boolean) => void
  const closed = new Promise<CloseReason>((r) => (finish = r))
  const opened = new Promise<boolean>((r) => (welcome = r))
  void closed.then(() => welcome(false))
  const stop = (reason: CloseReason) => {
    if (ended) return
    ended = true
    es.close()
    finish(reason)
  }
  const close = () => stop('closed')
  const failFrame = (error: unknown) => {
    if (ended) return
    console.warn('sync frame', error instanceof SyntaxError ? 'Barkpark returned invalid mutation JSON' : error)
    stop('frame')
  }
  es.addEventListener('welcome', () => {
    if (ended) return
    welcomed = true
    last = performance.now()
    reached(true)
    welcome(true)
  })
  es.addEventListener('mutation', (e) => {
    if (ended) return
    try {
      const frame = JSON.parse((e as MessageEvent<string>).data) as Frame | null
      if (!validEventId(frame?.eventId) || typeof frame?.type !== 'string' || !frame.type) throw new Error('Barkpark returned an invalid mutation frame')
      last = performance.now()
      void Promise.resolve(onFrame(frame)).catch(failFrame)
    } catch (error) {
      failFrame(error)
    }
  })
  es.addEventListener('overloaded', close)
  es.onerror = () => {
    if (ended) return
    if (!welcomed) reached(false)
    close()
  }
  const caughtUp = new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => {
      clearInterval(tick)
      resolve(ok)
    }
    const tick = setInterval(() => welcomed && (since === null || performance.now() - last >= QUIET_MS) && done(true), 50)
    void closed.then(() => done(false))
  })
  return {opened, caughtUp, closed, close}
}
