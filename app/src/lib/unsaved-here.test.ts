import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'

const hooks = registerHooks({
  resolve: (specifier, context, next) => next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
})
const {LIMIT_MS, unsavedHere} = await import('./unsaved-here.ts')
hooks.deregister()

class Request extends EventTarget {
  result: unknown
  error: unknown = null
  transaction: unknown = null
}
class Database extends EventTarget {
  closed = false
  during?: () => void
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
    this.during?.()
    return new Transaction(name, this.stores[name]!)
  }
  close() {
    this.closed = true
  }
}
class Transaction extends EventTarget {
  readonly objectStoreNames: string[]
  readonly rows: unknown[]
  error = null
  aborted = false
  constructor(name: string, rows: unknown[]) {
    super()
    this.objectStoreNames = [name]
    this.rows = rows
  }
  abort() {
    this.aborted = true
    this.dispatchEvent(new Event('abort'))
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
  get(key: string) {
    return answer((this.rows as {key: string; value: unknown}[]).find((r) => r.key === key)?.value)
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

function failing(name: string) {
  const r = new Request()
  setImmediate(() => {
    r.error = new DOMException('The disk failed', name)
    r.dispatchEvent(new Event('error'))
  })
  return r
}

function openMissing(created: () => void) {
  const r = new Request()
  setImmediate(() => {
    const tx = new Transaction('', [])
    r.result = new Database({})
    r.transaction = tx
    r.dispatchEvent(Object.assign(new Event('upgradeneeded'), {oldVersion: 0, newVersion: 1}))
    r.transaction = null
    if (tx.aborted) {
      r.result = undefined
      r.error = new DOMException('The transaction was aborted', 'AbortError')
      r.dispatchEvent(new Event('error'))
      return
    }
    created()
    r.dispatchEvent(new Event('success'))
  })
  return r
}

const REPLICA = 'barkever-alice'
const BASE = {notes: [], notebooks: [], rows: [], outbox: [] as unknown[], meta: []}

function device(t: TestContext, {owner, journal, replicas = {}, listed = Object.keys(replicas), open, journalText = journal === undefined ? undefined : JSON.stringify(journal)}: {journalText?: string; open?: (name: string) => Request; owner?: string; journal?: unknown; replicas?: Record<string, Record<string, unknown[]>>; listed?: string[] | null}) {
  const kept = new Map<string, string>()
  if (owner !== undefined) kept.set('barkever-owner', owner)
  if (journalText !== undefined) kept.set(`${REPLICA}-journal`, journalText)
  const databases = Object.fromEntries(Object.entries(replicas).map(([name, stores]) => [name, new Database(stores)]))
  const opened: string[] = []
  const created: string[] = []
  const fakes = {
    localStorage: {getItem: (k: string) => kept.get(k) ?? null, setItem: () => assert.fail('writes localStorage'), removeItem: () => assert.fail('clears localStorage')},
    indexedDB: {
      databases: listed ? async () => listed.map((name) => ({name, version: 1})) : undefined,
      open: (name: string, version?: number) => {
        assert.equal(version, undefined)
        opened.push(name)
        if (open) return open(name)
        return databases[name] ? answer(databases[name]) : openMissing(() => created.push(name))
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
  return {databases, opened, created}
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

test('body text in the journal that never reached the database counts', async (t) => {
  const line = (text: string) => [{id: 'p', type: 'paragraph', text}]
  device(t, {owner, journal: {n1: {seq: 1, steps: [{seq: 1, base: line('Low tide'), after: line('Low tide at six')}]}}, replicas: {[REPLICA]: BASE}})
  assert.equal(await unsavedHere(), true)
})

test('a database deleted between the listing and the open is not made again', async (t) => {
  const {opened, created} = device(t, {owner, listed: [REPLICA]})
  assert.equal(await unsavedHere(), false)
  assert.deepEqual(opened, [REPLICA])
  assert.deepEqual(created, [])
})

test('a browser that cannot list its databases still finds the change, and still makes no database', async (t) => {
  await t.test('a change is waiting', async (t) => {
    device(t, {owner, listed: null, replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}})
    assert.equal(await unsavedHere(), true)
  })
  await t.test('no database', async (t) => {
    const {created} = device(t, {owner, listed: null})
    assert.equal(await unsavedHere(), false)
    assert.deepEqual(created, [])
  })
})

test('another tab deleting the database during the check is let through at once', async (t) => {
  const {databases} = device(t, {owner, replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}})
  const db = databases[REPLICA]!
  let closedAtOnce = false
  db.during = () => {
    db.dispatchEvent(Object.assign(new Event('versionchange'), {oldVersion: 1, newVersion: null}))
    closedAtOnce = db.closed
  }
  assert.equal(await unsavedHere(), true)
  assert.equal(closedAtOnce, true)
})

test('nothing waiting, no owner or no database says nothing', async (t) => {
  for (const [name, here] of Object.entries({
    'nothing waiting': {owner, journal: {n1: {seq: 1, replayed: [{seq: 1, tab: 'x', at: 1}]}}, replicas: {[REPLICA]: BASE}},
    'no owner': {replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}},
    'only acknowledged stars': {owner, replicas: {[REPLICA]: {...BASE, meta: [{key: 'stars', value: {}}, {key: 'stars-acked', value: 3}]}}},
    'no database': {owner},
    'a database without an outbox': {owner, replicas: {[REPLICA]: {}}},
  })) await t.test(name, async (t) => {
    const {created} = device(t, here)
    assert.equal(await unsavedHere(), false)
    assert.deepEqual(created, [])
  })
})

test('only the last account on this device is looked at', async (t) => {
  const {opened} = device(t, {owner, replicas: {[REPLICA]: BASE, 'barkever-bob': {...BASE, outbox: [{id: 'n1'}]}}})
  assert.equal(await unsavedHere(), false)
  assert.deepEqual(opened, [REPLICA])
})

test('a star Barkpark has not taken yet counts', async (t) => {
  for (const on of [true, false]) await t.test(on ? 'starred' : 'unstarred', async (t) => {
    device(t, {owner, replicas: {[REPLICA]: {...BASE, meta: [{key: 'stars', value: {n1: on}}]}}})
    assert.equal(await unsavedHere(), true)
  })
})

function quiet(t: TestContext) {
  const said: string[] = []
  t.mock.method(console, 'warn', (...args: unknown[]) => void said.push(args.map(String).join(' ')))
  return said
}

test('a device that cannot be read is unknown, never nothing', async (t) => {
  const waiting = {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}
  for (const [name, here] of Object.entries({
    'the browser aborts the open by itself': {owner, replicas: waiting, open: () => failing('AbortError')},
    'the open fails': {owner, replicas: waiting, open: () => failing('UnknownError')},
    'a broken owner entry': {owner: '{', replicas: waiting},
    'no replica in the owner entry': {owner: '{"replica":7}', replicas: waiting},
  })) await t.test(name, async (t) => {
    quiet(t)
    device(t, here)
    assert.equal(await unsavedHere(), null)
  })
  await t.test('the read fails', async (t) => {
    quiet(t)
    const {databases} = device(t, {owner, replicas: waiting})
    databases[REPLICA]!.during = () => {
      throw new DOMException('The transaction failed', 'AbortError')
    }
    assert.equal(await unsavedHere(), null)
    assert.equal(databases[REPLICA]!.closed, true)
  })
})

test('a database another tab deletes before it could be read holds nothing', async (t) => {
  const {databases} = device(t, {owner, replicas: {[REPLICA]: BASE}})
  const db = databases[REPLICA]!
  db.during = () => {
    db.dispatchEvent(Object.assign(new Event('versionchange'), {oldVersion: 1, newVersion: null}))
    throw new DOMException('The connection is closing', 'InvalidStateError')
  }
  assert.equal(await unsavedHere(), false)
})

const turns = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done))
}

test('an open that never answers is unknown after the limit, and a connection that comes later is closed at once', async (t) => {
  const said = quiet(t)
  t.mock.timers.enable({apis: ['setTimeout']})
  const request = new Request()
  const late = new Database({...BASE, outbox: [{id: 'n1'}]})
  device(t, {owner, listed: [REPLICA], open: () => request})
  let known: boolean | null | undefined
  const looked = unsavedHere().then((x) => (known = x))
  await turns()
  t.mock.timers.tick(LIMIT_MS - 1)
  await turns()
  assert.equal(known, undefined)
  t.mock.timers.tick(1)
  await looked
  assert.equal(known, null)
  request.result = late
  request.dispatchEvent(new Event('success'))
  await turns()
  assert.equal(late.closed, true)
  assert.deepEqual(said, [`unsaved changes: this device did not answer within ${LIMIT_MS} ms`])
})

test('a read that never answers is unknown after the limit, and its connection is closed', async (t) => {
  const said = quiet(t)
  t.mock.timers.enable({apis: ['setTimeout']})
  const {databases} = device(t, {owner, replicas: {[REPLICA]: BASE}})
  const db = databases[REPLICA]!
  t.mock.method(Store.prototype, 'count', () => new Request())
  const looked = unsavedHere()
  await turns()
  assert.equal(db.closed, false)
  t.mock.timers.tick(LIMIT_MS)
  assert.equal(await looked, null)
  assert.equal(db.closed, true)
  assert.equal(said.length, 1)
})

test('a journal that cannot be read is unknown, is left as it is, and is never quoted', async (t) => {
  for (const [name, text] of Object.entries({
    'cut off': '{"n1":{"seq":1,"titles":[{"seq":1,"title":"Harbour secret',
    'a list': '["Harbour secret"]',
    'an entry that is text': '{"n1":"Harbour secret"}',
    'a title without a number': '{"n1":{"seq":1,"titles":[{"title":"Harbour secret"}]}}',
    'an old entry whose title lost its number': '{"n1":{"title":"Harbour secret"}}',
    'steps that are no list': '{"n1":{"seq":1,"steps":"Harbour secret"}}',
  })) await t.test(name, async (t) => {
    const said = quiet(t)
    device(t, {owner, journalText: text, replicas: {[REPLICA]: BASE}})
    assert.equal(await unsavedHere(), null)
    assert.equal(localStorage.getItem(`${REPLICA}-journal`), text)
    assert.equal(said.length, 1)
    assert.doesNotMatch(said[0]!, /Harbour|secret/)
  })
})

test('words that can be read count, whatever else in the journal cannot', async (t) => {
  device(t, {owner, journal: {n1: 'broken', n2: {seq: 1, titles: [{seq: 1, title: 'Tide'}]}}, replicas: {[REPLICA]: BASE}})
  assert.equal(await unsavedHere(), true)
})

test('a change in the database counts even when the journal cannot be read', async (t) => {
  device(t, {owner, journalText: '{', replicas: {[REPLICA]: {...BASE, outbox: [{id: 'n1'}]}}})
  assert.equal(await unsavedHere(), true)
})

test('a broken owner entry is never quoted', async (t) => {
  const said = quiet(t)
  device(t, {owner: '{"email":"alice@example.invalid'})
  assert.equal(await unsavedHere(), null)
  assert.equal(said.length, 1)
  assert.doesNotMatch(said[0]!, /alice|example/)
})
