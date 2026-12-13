import '../chaos/hooks.ts'
import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import {test, type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {QueryClient} from '@tanstack/react-query'
import {newDevice, replicaKey, use} from '../chaos/fake-db.ts'
import type {Prefs} from './model.ts'

// The cookie's account: this device's replica unless a test signs another account in.
let cookie: string | null | undefined
const account = () => (cookie === undefined ? replicaKey() : cookie)
const prefsServer = {
  read: async (): Promise<Prefs> => ({shortcuts: [], recents: []}),
  star: async (id: string) => ({shortcuts: [id]}),
  recent: async (id: string) => [id],
  movedFrom: async (replica: unknown) => (replica === account() && account() !== null ? undefined : {moved: account()}),
}
const serverFns: ((input: {data: unknown}) => Promise<unknown>)[] = []
Object.assign(globalThis, {prefsServer, serverFns})

const stubs: Record<string, string> = {
  '@tanstack/react-start': `
    export function createServerFn() {
      return { validator: createServerFn, handler: (run) => { const fn = async (input) => run(input); globalThis.serverFns.push(fn); return fn } }
    }
  `,
  '../server/prefs': `
    export const readPrefs = () => globalThis.prefsServer.read()
    export const setShortcut = (id) => globalThis.prefsServer.star(id)
    export const pushRecent = (id) => globalThis.prefsServer.recent(id)
  `,
  '../server/session': `
    export const movedFrom = (replica) => globalThis.prefsServer.movedFrom(replica)
    export const movedOrStale = async (replica) => {
      if (typeof replica !== 'string') throw new Error('this tab runs older Barkever code; reload it')
      return globalThis.prefsServer.movedFrom(replica)
    }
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
const {isClosed} = await import('./local-copy.ts')
const [fetchPrefs, pushRecentFn, starFn] = serverFns

const page = new EventTarget()
Object.assign(globalThis, {addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page)})
let lock = Promise.resolve<unknown>(undefined)
const request = (_name: string, run: () => Promise<unknown>) => {
  const held = lock.then(run)
  lock = held.catch(() => undefined)
  return held
}
Object.defineProperty(navigator, 'locks', {configurable: true, get: () => ({request})})

const offline = async (): Promise<Prefs> => {
  throw new Error('offline')
}

test('an offline recent stays local even when an earlier online write answers', async (t) => {
  use(newDevice('recent-offline'))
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

test('a prefs call without a replica key, or with an empty one, never reaches Barkpark', async (t) => {
  use(newDevice('prefs-no-key'))
  const reads = t.mock.method(prefsServer, 'read')
  const stars = t.mock.method(prefsServer, 'star')
  const recents = t.mock.method(prefsServer, 'recent')
  const calls = (replica: unknown) => [
    fetchPrefs({data: {replica}}),
    pushRecentFn({data: {id: 'n1', replica}}),
    starFn({data: {id: 'n1', on: true, replica}}),
  ]
  for (const replica of [undefined, null]) {
    for (const reply of await Promise.allSettled(calls(replica))) assert.equal(reply.status, 'rejected')
  }
  for (const reply of await Promise.all(calls(''))) assert.deepEqual(reply, {moved: replicaKey()})
  assert.equal(reads.mock.callCount() + stars.mock.callCount() + recents.mock.callCount(), 0)
  await Promise.all(calls(replicaKey()))
  assert.deepEqual([reads.mock.callCount(), stars.mock.callCount(), recents.mock.callCount()], [1, 1, 1])
})

// A tab still running the code from before the replica check calls with the old shapes, and its star queue deletes a
// star on any answer. Each old call must fail, so that tab keeps its stars and cached prefs until it is reloaded.
test('a prefs call shaped by a tab running older code fails instead of answering, and never reaches Barkpark', async (t) => {
  use(newDevice('prefs-old-tab'))
  const reads = t.mock.method(prefsServer, 'read')
  const stars = t.mock.method(prefsServer, 'star')
  const recents = t.mock.method(prefsServer, 'recent')
  const replies = await Promise.allSettled([fetchPrefs({data: undefined}), pushRecentFn({data: 'n1'}), starFn({data: {id: 'n1', on: true}})])
  assert.deepEqual(replies.map((r) => r.status), ['rejected', 'rejected', 'rejected'])
  assert.equal(reads.mock.callCount() + stars.mock.callCount() + recents.mock.callCount(), 0)
})

// Signing another account in closes this tab for good, so these run last.
const signInElsewhere = (t: TestContext, replica: string) => {
  cookie = replica
  t.after(() => void (cookie = undefined))
}

test('a prefs read after another account signed in caches nothing and closes the tab', async (t) => {
  const device = newDevice('prefs-mine')
  use(device)
  const mine = {shortcuts: ['pier'], recents: ['quay']}
  device.stores.meta.set('prefs', mine)
  const reads = t.mock.method(prefsServer, 'read', async () => ({shortcuts: ['theirs'], recents: ['theirs']}))
  signInElsewhere(t, 'chaos-someone-else')
  assert.deepEqual(await new QueryClient().fetchQuery(prefsQuery), mine)
  assert.equal(reads.mock.callCount(), 0)
  assert.deepEqual(device.stores.meta.get('prefs'), mine)
  assert.equal(isClosed(), true)
})

test('a star or a recent after another account signed in sends nothing to Barkpark and keeps the star queued here', async (t) => {
  Object.defineProperty(navigator, 'onLine', {configurable: true, get: () => true})
  t.after(() => Reflect.deleteProperty(navigator, 'onLine'))
  t.mock.method(console, 'warn', () => {})
  const device = newDevice('stars-mine')
  use(device)
  device.stores.meta.set('stars', {pier: true})
  const stars = t.mock.method(prefsServer, 'star')
  const recents = t.mock.method(prefsServer, 'recent')
  signInElsewhere(t, 'chaos-someone-else')
  const qc = new QueryClient()
  qc.setQueryData(prefsQuery.queryKey, {shortcuts: [], recents: []})
  t.after(sendStarsWhenOnline(qc))
  rememberRecent(qc, 'quay')
  await setImmediate()
  await lock
  await setImmediate()
  assert.equal(stars.mock.callCount(), 0)
  assert.equal(recents.mock.callCount(), 0)
  assert.deepEqual(device.stores.meta.get('stars'), {pier: true})
  assert.equal(device.stores.meta.get('prefs'), undefined)
  assert.deepEqual(qc.getQueryData(prefsQuery.queryKey), {shortcuts: [], recents: ['quay']})
  assert.equal(isClosed(), true)
})
