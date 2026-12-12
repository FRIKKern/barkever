import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {isLocalCopy, syncStatus} from '../lib/local-copy.ts'
import type {Manifest} from '../server/sync.ts'

const {startSync} = await import('./engine.ts')

test('repeated malformed replay recovers through a full manifest and keeps receiving live updates', async (t) => {
  const d = newDevice('replay-recovery')
  use(d)
  const {meta, notebooks, notes} = d.stores
  meta.set('cursor', 10)
  meta.set('seen', [12])
  const sources: Source[] = []
  class Source extends EventTarget {
    closed = false
    readonly url: string
    constructor(url: string) {
      super()
      this.url = url
      sources.push(this)
    }
    close() { this.closed = true }
    welcome() { this.dispatchEvent(new Event('welcome')) }
    send(frame: object) { this.dispatchEvent(new MessageEvent('mutation', {data: JSON.stringify(frame)})) }
  }
  const page = new EventTarget()
  const originals = new Map<string, PropertyDescriptor | undefined>()
  const document = {querySelector: (selector: string) => selector === 'meta[name="barkever-local-copy"][content="1"]' ? {} : null}
  for (const [name, value] of Object.entries({window: page, document, dispatchEvent: page.dispatchEvent.bind(page), EventSource: Source, BroadcastChannel: class { postMessage() {} }})) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {value, configurable: true})
  }
  t.mock.getter(globalThis, 'navigator', () => ({
    onLine: true,
    locks: {request: (_name: string, _options: unknown, work: (lock: object) => Promise<void>) => work({})},
  }) as unknown as Navigator)
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'))
  t.mock.method(console, 'warn', () => {})
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  t.after(async () => {
    page.dispatchEvent(new Event('offline'))
    await setImmediate()
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    }
  })

  const updatedAt = '2026-01-01T00:00:00.000Z'
  const recovered = {_id: 'history', _type: 'notebook', _rev: 'r3', name: 'Recovered', _updatedAt: updatedAt}
  const recoveredNote = {_id: 'note', _type: 'note', _rev: 'r4', title: 'Recovered note'}
  const manifest = {notebook: [{id: recovered._id, rev: recovered._rev}], note: [{id: recoveredNote._id, rev: recoveredNote._rev}]}
  let manifests = 0
  let finishManifest!: (result: Manifest) => void
  const reads: [string, string[]][] = []
  answer({
    mutate: async () => assert.fail('unexpected push'),
    manifest: async () => ++manifests === 1 ? manifest : new Promise((done) => { finishManifest = done }),
    docs: async (type, ids) => {
      reads.push([type, ids])
      if (type === 'note' && manifests === 1) throw new Error('refetch interrupted')
      return type === 'note' ? [recoveredNote] : [recovered]
    },
  })

  const bad = {eventId: 11, mutation: 'create', type: 'notebook', documentId: 'history', previousRev: null, result: recovered}
  const kept = () => {
    assert.equal(meta.get('cursor'), 10)
    assert.deepEqual(meta.get('seen'), [12])
  }
  const status = () => syncStatus('online', 0, isLocalCopy())
  startSync()
  await setImmediate()
  assert.equal(status(), 'Local copy — not synced')
  for (const index of [0, 1]) {
    const source = sources[index]
    assert.equal(source.url, '/api/listen?since=10')
    source.welcome()
    source.send(bad)
    await setImmediate()
    assert.equal(source.closed, true)
    assert.equal(notebooks.size, 0)
    assert.equal(manifests, 0)
    kept()
    await advance(2000)
  }

  const interrupted = sources[2]
  assert.equal(interrupted.url, '/api/listen')
  interrupted.welcome()
  await setImmediate()
  assert.equal(interrupted.closed, true)
  assert.equal(manifests, 1)
  assert.deepEqual(reads, [['notebook', ['history']], ['note', ['note']]])
  assert.equal(notes.size, 0)
  assert.equal(status(), 'Local copy — not synced')
  kept()

  await advance(2000)
  const live = sources[3]
  assert.equal(live.url, '/api/listen')
  live.welcome()
  await setImmediate()
  assert.equal(manifests, 2)
  assert.equal(status(), 'Local copy — not synced')
  const during = {_id: 'during', _type: 'notebook', _rev: 'r5', name: 'Arrived during recovery', _updatedAt: updatedAt}
  live.send({eventId: 15, mutation: 'create', type: 'notebook', documentId: 'during', rev: 'r5', previousRev: null, result: during})
  await advance(350)
  kept()
  finishManifest({...manifest, notebook: [...manifest.notebook, {id: during._id, rev: during._rev}]})
  await setImmediate()
  assert.deepEqual(reads.at(-1), ['note', ['note']])
  assert.equal((notes.get('note') as typeof recoveredNote)._rev, 'r4')
  assert.deepEqual(notebooks.get('history'), recovered)
  assert.deepEqual(notebooks.get('during'), during)
  assert.equal(meta.get('cursor'), null)
  assert.deepEqual(meta.get('seen'), [])
  assert.equal(status(), 'Synced')

  await advance(50)
  const latest = {...recovered, _rev: 'r6', name: 'Live update'}
  live.send({eventId: 16, mutation: 'patch', type: 'notebook', documentId: 'history', rev: 'r6', previousRev: 'r3', result: latest})
  await setImmediate()
  assert.deepEqual(notebooks.get('history'), latest)
  assert.equal(live.closed, false)
  assert.equal(sources.length, 4)
  assert.equal(manifests, 2)
  await advance(300)
  assert.deepEqual(meta.get('seen'), [15, 16])
})
