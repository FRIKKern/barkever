import '../chaos/hooks.ts'
import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {QueryClient} from '@tanstack/react-query'
import {newDevice, use} from '../chaos/fake-db.ts'
import type {Prefs} from './model.ts'

const prefsServer = {
  read: async (): Promise<Prefs> => ({shortcuts: [], recents: []}),
  star: async (id: string) => ({shortcuts: [id]}),
  recent: async (id: string) => [id],
}
Object.assign(globalThis, {prefsServer})

const stubs: Record<string, string> = {
  '@tanstack/react-start': `
    export function createServerFn() {
      return { validator: createServerFn, handler: (run) => async (input) => run(input) }
    }
  `,
  '../server/prefs': `
    export const readPrefs = () => globalThis.prefsServer.read()
    export const setShortcut = (id) => globalThis.prefsServer.star(id)
    export const pushRecent = (id) => globalThis.prefsServer.recent(id)
  `,
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    const stub = stubs[specifier]
    return stub ? {url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true} : next(specifier, context)
  },
})
const {libraryQuery, prefsQuery, rememberRecent, sendStarsWhenOnline} = await import('./library.ts')
hook.deregister()

const page = new EventTarget()
Object.assign(globalThis, {addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page)})
let lock = Promise.resolve<unknown>(undefined)
Object.defineProperty(navigator, 'locks', {configurable: true, get: () => ({request: (_name: string, run: () => Promise<unknown>) => (lock = lock.then(run))})})

const offline = async (): Promise<Prefs> => {
  throw new Error('offline')
}

test('an offline recent stays local even when an earlier online write answers', async (t) => {
  let online = true
  Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => online})
  t.after(() => Reflect.deleteProperty(navigator, 'onLine'))
  let reply!: (recents: string[]) => void
  const answer = new Promise<string[]>((resolve) => (reply = resolve))
  const sends = t.mock.method(prefsServer, 'recent', () => answer)
  const qc = new QueryClient()
  qc.setQueryData(prefsQuery.queryKey, {shortcuts: [], recents: []})

  rememberRecent(qc, 'online')
  await setImmediate()
  online = false
  rememberRecent(qc, 'offline')
  reply(['online'])
  await setImmediate()

  assert.deepEqual(sends.mock.calls.map(({arguments: args}) => args), [['online']])
  assert.deepEqual(qc.getQueryData(prefsQuery.queryKey), {shortcuts: [], recents: ['offline', 'online']})
})

test('a slow prefs read cannot overwrite the cached result of draining the offline star queue', async (t) => {
  const device = newDevice('prefs-race')
  use(device)
  const meta = device.stores.meta
  meta.set('prefs', {shortcuts: [], recents: ['recent']})
  meta.set('stars', {pier: true})
  let reading!: () => void
  let returned!: (prefs: Prefs) => void
  const read = new Promise<void>((resolve) => (reading = resolve))
  const oldPrefs = new Promise<Prefs>((resolve) => (returned = resolve))
  t.mock.method(prefsServer, 'read', () => {
    reading()
    return oldPrefs
  })

  const qc = new QueryClient()
  const initial = qc.fetchQuery(prefsQuery)
  await read
  t.after(sendStarsWhenOnline(qc))
  await setImmediate()
  returned({shortcuts: [], recents: ['recent']})
  await initial
  await lock

  t.mock.method(prefsServer, 'read', offline)
  assert.deepEqual(await new QueryClient().fetchQuery(prefsQuery), {shortcuts: ['pier'], recents: ['recent']})
  assert.deepEqual(meta.get('stars'), {})
})

test('a successful queued star is cached even before this device has read prefs', async (t) => {
  const device = newDevice('prefs-cold')
  use(device)
  device.stores.meta.set('stars', {pier: true})
  t.mock.method(prefsServer, 'read', offline)
  t.after(sendStarsWhenOnline(new QueryClient()))
  await setImmediate()
  await lock
  assert.deepEqual(await new QueryClient().fetchQuery(prefsQuery), {shortcuts: ['pier'], recents: []})
})

test('a failed cache write leaves the star intent to retry', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  t.mock.method(console, 'warn', () => {})
  const device = newDevice('prefs-cache-failure')
  use(device)
  const meta = device.stores.meta
  meta.set('prefs', {shortcuts: [], recents: []})
  meta.set('stars', {pier: true})
  const save = meta.set.bind(meta)
  const cacheWrite = t.mock.method(meta, 'set', (key: string, value: unknown) => {
    if (key === 'prefs') throw new Error('cache write failed')
    return save(key, value)
  })
  t.after(sendStarsWhenOnline(new QueryClient()))
  await setImmediate()
  await lock
  assert.equal(cacheWrite.mock.calls[0]?.arguments[0], 'prefs')
  assert.deepEqual(meta.get('stars'), {pier: true})
})

test('cached prefs remain readable without Web Locks', async (t) => {
  t.mock.getter(navigator, 'locks', () => undefined)
  const device = newDevice('prefs-no-locks')
  use(device)
  const prefs = {shortcuts: ['pier'], recents: ['recent']}
  device.stores.meta.set('prefs', prefs)
  t.mock.method(prefsServer, 'read', offline)
  assert.deepEqual(await new QueryClient().fetchQuery(prefsQuery), prefs)
})

test('a star send held in another tab never holds up reading prefs', {timeout: 2_000}, async (t) => {
  const device = newDevice('prefs-held-send')
  use(device)
  device.stores.meta.set('stars', {pier: true})
  let answer!: (shortcuts: {shortcuts: string[]}) => void
  t.mock.method(prefsServer, 'star', () => new Promise((resolve) => (answer = resolve)))
  t.mock.method(prefsServer, 'read', async () => ({shortcuts: ['quay'], recents: ['recent']}))
  const stop = sendStarsWhenOnline(new QueryClient())
  try {
    await setImmediate()
    assert.equal(typeof answer, 'function')
    assert.deepEqual(await new QueryClient().fetchQuery(prefsQuery), {shortcuts: ['quay', 'pier'], recents: ['recent']})
  } finally {
    answer?.({shortcuts: ['quay', 'pier']})
    await lock
    stop()
  }
})

test('a note whose queued edit waits on a field Barkpark sent malformed reads as held, and one with only a malformed field does not', async () => {
  const device = newDevice('library-held')
  use(device)
  const flagged = {_id: 'held', _type: 'note' as const, _rev: 'r2', tags: ['harbor'], _raw: {title: 42}}
  device.stores.notes.set('held', {...flagged, title: 'Local'})
  device.stores.outbox.set('held', {id: 'held', base: flagged, v: 1, at: 0})
  device.stores.notes.set('flagged', {...flagged, _id: 'flagged'})
  const {notes} = await new QueryClient().fetchQuery(libraryQuery)
  assert.deepEqual(notes.map((n) => [n.id, n.unreadable, n.held]).sort(), [['flagged', ['title'], undefined], ['held', ['title'], true]])
})
