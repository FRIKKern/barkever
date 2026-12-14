import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {notify} from '../replica/bus.ts'
import type {DocType} from '../replica/note.ts'
import type {Pushed} from '../server/sync.ts'

const network = 'data:text/javascript,' + encodeURIComponent(`
  export let suspect, caught, close, resume
  export let sessions = 0
  let paused
  export function pauseFeed() {
    paused = new Promise(done => { resume = done })
  }
  export async function openFeed(onSuspect) {
    await paused
    suspect = onSuspect
    return {since: null, onFrame() {}, drained: async () => {}, caughtUp() {}, close() {}}
  }
  export function openStream() {
    sessions++
    const caughtUp = new Promise(done => { caught = done })
    const closed = new Promise(done => { close = done })
    return {opened: Promise.resolve(true), caughtUp, closed, close}
  }
`)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/sync/engine.ts') && ['./feed', './stream'].includes(specifier)) {
      return {url: network, shortCircuit: true}
    }
    return next(specifier, context)
  },
})
const {startSync} = await import('./engine.ts')
const stream = await import(network) as {
  suspect: (type: DocType, id: string) => void
  caught: (ok: boolean) => void
  close: () => void
  sessions: number
  pauseFeed: () => void
  resume: () => void
}
hooks.deregister()

const stall = (signal?: AbortSignal) => new Promise<never>((_done, reject) => {
  signal?.addEventListener('abort', () => reject(signal.reason), {once: true})
})

test('sync retries suspect reads and reconnects after stalled RPCs while retaining uncertain writes', async (t) => {
  const page = new EventTarget()
  const channel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel')!
  Object.defineProperty(globalThis, 'window', {value: page, configurable: true})
  Object.defineProperty(globalThis, 'BroadcastChannel', {value: class { postMessage() {} }, configurable: true})
  t.after(async () => {
    stream.caught?.(false)
    stream.close?.()
    await setImmediate()
    Reflect.deleteProperty(globalThis, 'window')
    Object.defineProperty(globalThis, 'BroadcastChannel', channel)
  })
  let loseLock!: () => void
  t.mock.getter(globalThis, 'navigator', () => ({
    onLine: true,
    locks: {
      request: (_name: string, _options: unknown, work: (lock: object) => Promise<void>) =>
        Promise.race([work({}), new Promise<never>((_done, reject) => { loseLock = () => reject(new Error('lock lost')) })]),
    },
  }) as unknown as Navigator)
  t.mock.method(console, 'warn', () => {})
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms)
    return controller.signal
  })
  const d = newDevice('dev')
  const reads: string[][] = []
  const writes: (AbortSignal | undefined)[] = []
  const accepted = {status: 200, docs: [{_id: 'n1', _type: 'note', _rev: 'r1', title: 'Queued'}]}
  let finishAbandoned!: (response: Pushed) => void
  let suspectRead: AbortSignal | undefined
  answer({
    mutate: async (_ms, signal): Promise<Pushed> => {
      writes.push(signal)
      if (writes.length === 1) return new Promise((done) => { finishAbandoned = done })
      if (writes.length === 2) return stall(signal)
      return accepted
    },
    manifest: async () => ({note: [], notebook: []}),
    docs: async (_type, ids, signal) => {
      reads.push(ids)
      if (reads.length === 1) {
        stream.suspect('note', 'during')
        throw new Error('retry this read')
      }
      if (ids.includes('work')) {
        suspectRead = signal
        return stall(signal)
      }
      return []
    },
  })

  startSync()
  await setImmediate()
  assert.equal(stream.sessions, 0)
  use(d)
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(stream.sessions, 1)
  stream.suspect('note', 'replay')
  assert.equal(d.stores.meta.get('synced'), undefined, 'not caught up yet, so the pane may not call this device synced')
  stream.caught(true)
  await setImmediate()
  assert.equal(d.stores.meta.get('synced'), true, 'catching up once marks the device synced for the note pane')
  stream.suspect('note', 'live')
  t.mock.timers.tick(500)
  await setImmediate()
  assert.deepEqual(reads, [['replay', 'live']])
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.deepEqual(reads[1]?.sort(), ['during', 'live', 'replay'])

  d.stores.notes.set('n1', {_id: 'n1', _type: 'note', title: 'Queued'})
  d.stores.outbox.set('n1', {id: 'n1', base: null, v: 1, at: 0})
  notify({kind: 'local', ids: ['n1']})
  t.mock.timers.tick(0)
  await setImmediate()
  assert.equal(writes.length, 1)
  stream.close()
  await setImmediate()
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(stream.sessions, 2)
  assert.equal(writes[0]?.reason?.name, 'AbortError')
  finishAbandoned(accepted)
  await setImmediate()
  assert.ok(d.stores.outbox.has('n1'))

  t.mock.timers.tick(0)
  await setImmediate()
  assert.equal(writes.length, 2)
  t.mock.timers.tick(15_000)
  await setImmediate()
  assert.equal(writes[1]?.reason?.name, 'TimeoutError')
  assert.ok(d.stores.outbox.has('n1'))
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(writes.length, 3)
  assert.equal(d.stores.outbox.size, 0)
  assert.equal(stream.sessions, 2)

  stream.suspect('notebook', 'work')
  stream.caught(true)
  await setImmediate()
  t.mock.timers.tick(500)
  await setImmediate()
  assert.deepEqual(reads.at(-1), ['work'])

  stream.close()
  await setImmediate()
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(suspectRead?.reason?.name, 'AbortError')
  assert.equal(stream.sessions, 3)

  stream.caught(false)
  stream.close()
  await setImmediate()
  stream.pauseFeed()
  t.mock.timers.tick(2000)
  await setImmediate()
  loseLock()
  await setImmediate()
  stream.resume()
  await setImmediate()
  assert.equal(stream.sessions, 3)
})
