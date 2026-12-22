import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
})
const {unsavedHere} = await import('./unsaved-here.ts')
hooks.deregister()

class Request extends EventTarget {
  result: unknown
  error: unknown = null
  transaction: unknown = null
}
class Database extends EventTarget {
  closed = false
  readonly stores: Record<string, unknown[]>
  constructor(stores: Record<string, unknown[]>) {
    super()
    this.stores = stores
  }
  get objectStoreNames() {
    const names = Object.keys(this.stores)
    return Object.assign(names, {contains: (n: string) => names.includes(n)})
  }
  transaction(name: string, mode: string) {
    assert.equal(mode, 'readonly')
    return new Transaction(name, this.stores[name]!)
  }
  close() {
    this.closed = true
  }
}
class Transaction extends EventTarget {
  readonly objectStoreNames: string[]
  readonly rows: unknown[]
  constructor(name: string, rows: unknown[]) {
    super()
    this.objectStoreNames = [name]
    this.rows = rows
  }
  objectStore() {
    return new Store(this.rows)
  }
}
class Store {
  readonly rows: unknown[]
  constructor(rows: unknown[]) {
    this.rows = rows
  }
  count() {
    return answer(this.rows.length)
  }
}
class Index {}
class Cursor {}
class KeyRange {}

function answer(result: unknown) {
  const r = new Request()
  setImmediate(() => {
    r.result = result
    r.dispatchEvent(new Event('success'))
  })
  return r
}

const REPLICA = 'barkever-alice'
const BASE = {notes: [], notebooks: [], rows: [], outbox: [] as unknown[], meta: []}

function device(t: TestContext, {owner, journal, replicas = {}}: {owner?: string; journal?: unknown; replicas?: Record<string, Record<string, unknown[]>>}) {
  const kept = new Map<string, string>()
  if (owner !== undefined) kept.set('barkever-owner', owner)
  if (journal !== undefined) kept.set(`${REPLICA}-journal`, JSON.stringify(journal))
  const databases = Object.fromEntries(Object.entries(replicas).map(([name, stores]) => [name, new Database(stores)]))
  const opened: string[] = []
  const fakes = {
    localStorage: {getItem: (k: string) => kept.get(k) ?? null, setItem: () => assert.fail('writes localStorage'), removeItem: () => assert.fail('clears localStorage')},
    indexedDB: {
      databases: async () => Object.keys(databases).map((name) => ({name, version: 1})),
      open: (name: string, version?: number) => {
        assert.equal(version, undefined)
        opened.push(name)
        return answer(databases[name] ?? assert.fail('opens a database that is not there'))
      },
      deleteDatabase: () => assert.fail('deletes a database'),
    },
    IDBRequest: Request, IDBOpenDBRequest: Request, IDBDatabase: Database, IDBTransaction: Transaction, IDBObjectStore: Store, IDBIndex: Index, IDBCursor: Cursor, IDBKeyRange: KeyRange,
  }
  const before = Object.keys(fakes).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const)
  for (const [k, value] of Object.entries(fakes)) Object.defineProperty(globalThis, k, {value, configurable: true, writable: true})
  t.after(() => {
    for (const [k, was] of before) if (was) Object.defineProperty(globalThis, k, was)
    else Reflect.deleteProperty(globalThis, k)
  })
  return {databases, opened}
}

const owner = JSON.stringify({email: 'alice@example.invalid', replica: REPLICA})

test('a change waiting for Barkpark counts, and looking at it changes nothing and closes the database', async (t) => {
  const {databases} = device(t, {owner, replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}})
  assert.equal(await unsavedHere(), true)
  assert.equal(databases[REPLICA]!.closed, true)
})

test('words in the journal that never reached the database count', async (t) => {
  device(t, {owner, journal: {n1: {seq: 1, titles: [{seq: 1, title: 'Tide'}]}}, replicas: {[REPLICA]: BASE}})
  assert.equal(await unsavedHere(), true)
})

test('nothing waiting, no owner, a broken owner entry or no database says nothing', async (t) => {
  for (const [name, here] of Object.entries({
    'nothing waiting': {owner, journal: {n1: {seq: 1, replayed: [{seq: 1, tab: 'x', at: 1}]}}, replicas: {[REPLICA]: BASE}},
    'no owner': {replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}},
    'a broken owner entry': {owner: '{', replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}},
    'no replica in the owner entry': {owner: '{"replica":7}', replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}},
    'no database': {owner},
    'a database without an outbox': {owner, replicas: {[REPLICA]: {}}},
  })) await t.test(name, async (t) => {
    device(t, here)
    assert.equal(await unsavedHere(), false)
  })
})

test('only the last account on this device is looked at', async (t) => {
  const {opened} = device(t, {owner, replicas: {[REPLICA]: BASE, 'barkever-bob': {...BASE, outbox: [{id: 'n1'}]}}})
  assert.equal(await unsavedHere(), false)
  assert.deepEqual(opened, [REPLICA])
})
