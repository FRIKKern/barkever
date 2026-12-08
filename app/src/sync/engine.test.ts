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

test('sync retries startup and suspect reads, and drains writes before reconnecting', async (t) => {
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
  const d = newDevice('dev')
  const reads: string[][] = []
  let finishWrite: ((response: Pushed) => void) | undefined
  answer({
    mutate: () => new Promise((done) => { finishWrite = done }),
    manifest: async () => ({note: [], notebook: []}),
    docs: async (_type, ids) => {
      reads.push(ids)
      if (reads.length === 1) {
        stream.suspect('note', 'during')
        throw new Error('retry this read')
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
  stream.caught(true)
  await setImmediate()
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
  assert.ok(finishWrite)
  stream.close()
  await setImmediate()
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(stream.sessions, 1)
  finishWrite({status: 200, docs: [{_id: 'n1', _type: 'note', _rev: 'r1', title: 'Queued'}]})
  await setImmediate()
  t.mock.timers.tick(2000)
  await setImmediate()
  assert.equal(stream.sessions, 2)

  stream.suspect('notebook', 'work')
  stream.caught(true)
  await setImmediate()
  t.mock.timers.tick(500)
  await setImmediate()
  assert.deepEqual(reads.at(-1), ['work'])

  stream.close()
  await setImmediate()
  stream.pauseFeed()
  t.mock.timers.tick(2000)
  await setImmediate()
  loseLock()
  await setImmediate()
  stream.resume()
  await setImmediate()
  assert.equal(stream.sessions, 2)
})
