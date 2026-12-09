import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {board} from '../lib/board.ts'
import {fromMarkdown} from '../lib/markdown-in.ts'
import {toNote} from '../lib/note-docs.ts'
import {shelve} from '../lib/notebooks.ts'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import type {ServerDoc} from './sync.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && context.parentURL?.endsWith('/server/barkpark.ts')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false', shortCircuit: true}
    }
    return next(specifier, context)
  },
})
const {docsById, manifest, mutate} = await import('./sync.ts')
const {push} = await import('../sync/push.ts')
const {createNote, editBody, editTitle, tick} = await import('../replica/local.ts')
hooks.deregister()

const origin = 'https://barkpark.invalid'
const RESERVED = ['_id', '_type', '_rev', '_draft', '_publishedId', '_createdAt', '_updatedAt']

type Row = {workspace: string; project: string; dataset: string; doc: ServerDoc}
type Scope = {workspace: string; project?: string}

function barkpark(t: TestContext) {
  const rows: Row[] = []
  const requests: string[] = []
  const sent: unknown[] = []
  const prior = process.env
  process.env = {BARKPARK_URL: origin}
  t.after(() => { process.env = prior })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const {pathname, searchParams} = new URL(url)
    requests.push(`${init.method ?? 'GET'} ${pathname}`)
    const [, workspace, project, rest] = pathname.match(/^\/w\/([^/]+)\/p\/([^/]+)(\/.*)$/) ?? []
    const data = rest?.match(/^\/v1\/data\/(mutate|query)\/([^/]+)(?:\/([^/]+))?$/)
    if (!data) return Response.json({error: {code: 'not_found'}}, {status: 404})
    const [, verb, dataset, type] = data
    const scoped = (r: Row) => r.workspace === workspace && r.project === project && r.dataset === dataset
    if (verb === 'query') {
      const ids = searchParams.get('filter[_id][in]')?.split(',')
      const documents = rows.filter((r) => scoped(r) && r.doc._type === type && (!ids || ids.includes(r.doc._id))).map((r) => r.doc)
      return Response.json({result: {documents, hasMore: false, total: documents.length}})
    }
    const {mutations} = JSON.parse(String(init.body))
    sent.push(mutations)
    const results = mutations.map((m: Record<string, Record<string, unknown>>) => {
      const [[operation, body]] = Object.entries(m)
      const rev = `r${requests.length}`
      if (operation === 'create') {
        const doc = {...body, _rev: rev} as ServerDoc
        rows.push({workspace, project, dataset, doc})
        return {id: doc._id, operation, document: doc}
      }
      const row = rows.find((r) => scoped(r) && r.doc._id === body.id)
      if (!row) return null
      const set = Object.entries(body.set as object).filter(([key]) => !RESERVED.includes(key))
      row.doc = {...row.doc, ...Object.fromEntries(set), _rev: rev}
      return {id: row.doc._id, operation, document: row.doc}
    })
    return results.includes(null) ? Response.json({error: {code: 'not_found'}}, {status: 404}) : Response.json({results})
  })
  return {rows, requests, sent}
}

const bpBoard = (rows: Row[], {workspace, project}: Scope) =>
  rows.filter((r) => r.doc._type === 'task' && r.workspace === workspace && (!project || r.project === project)).map((r) => r.doc._id)

const BOARD_SCOPES: Scope[] = [{workspace: 'guerrilla'}, {workspace: 'default', project: 'default'}, {workspace: 'barkever'}, {workspace: 'barkever', project: 'default'}]

test('a checklist task Barkever creates and ticks lands as a note in barkever/default, never on any bp board', async (t) => {
  const server = barkpark(t)
  use(newDevice('dev-board'))
  answer({mutate, docs: docsById, manifest})

  const {blocks} = fromMarkdown('- [ ] Pack the tent\n- [ ] Pack a torch\n', {fallback: 'Trip', id: () => 'list-1', resolve: () => undefined})
  assert.equal(blocks[0].task, true)
  await createNote({id: 'trip', notebook: 'nb-inbox', blockId: 'p1', title: 'Trip'})
  await editBody('trip', [{id: 'p1', type: 'paragraph'}], blocks)
  await push()

  const stored = () => server.rows.map((r) => r.doc)
  const tasks = () => board(stored().map(toNote), shelve([]), () => undefined).columns.flatMap((c) => c.cards.flatMap((card) => card.tasks))
  assert.deepEqual(tasks().map((x) => [x.text, x.done]), [['Pack the tent', false], ['Pack a torch', false]])

  await tick('trip', tasks()[0].box)
  await push()
  assert.deepEqual(tasks().map((x) => [x.text, x.done]), [['Pack the tent', true], ['Pack a torch', false]])

  assert.deepEqual(server.rows.map((r) => [r.workspace, r.project, r.dataset, r.doc._type]), [['barkever', 'default', 'fixtures', 'note']])
  assert.ok(server.requests.length >= 2)
  for (const request of server.requests) assert.match(request, /^(?:POST|GET) \/w\/barkever\/p\/default\/v1\/data\/(?:mutate|query)\/fixtures(?:\/note)?$/)
  for (const scope of BOARD_SCOPES) assert.deepEqual(bpBoard(server.rows, scope), [], JSON.stringify(scope))

  server.rows.push({workspace: 'barkever', project: 'default', dataset: 'fixtures', doc: {_id: 'task-bp', _type: 'task', _rev: 'r1', title: 'Pack the tent'}})
  assert.deepEqual(bpBoard(server.rows, {workspace: 'barkever'}), ['task-bp'])
})

test('Barkever refuses before fetch to create a task or retype a note into one', async (t) => {
  const server = barkpark(t)
  const task = {_id: 'task-1', _type: 'task', title: 'Pack the tent'}
  for (const write of [
    {create: task},
    {createOrReplace: task},
    {patch: {id: 'trip', type: 'task', set: {title: 'Pack the tent'}}},
    {patch: {id: 'trip', type: 'note', set: {_type: 'task'}}},
    {patch: {id: 'trip', type: 'note', setIfMissing: {_type: 'task'}}},
    {patch: {id: 'trip', type: 'note', unset: ['_type']}},
    {patch: {id: 'trip', type: 'note', set: {'_type[0]': 'task'}}},
    {patch: {id: 'trip', type: 'note', set: {'body.blocks[0]._type': 'task'}}},
    {patch: {id: 'trip', type: 'note', inc: {_rev: 1}}},
    {patch: {id: 'trip', type: 'note', diffMatchPatch: {_type: '@@ -1,4 +1,4 @@\n-note\n+task\n'}}},
    {patch: {id: 'trip', type: 'note', _type: 'task'}},
    {patch: {id: 'trip', type: 'note', set: [['_type', 'task']]}},
    {patch: {id: 'trip', type: 'note', ifRevisionID: 1}},
  ]) {
    assert.equal((await mutate([write])).status, 400, JSON.stringify(write))
  }
  assert.deepEqual(server.requests, [])
})

for (const anchor of ['before', 'after', 'replace']) {
  test(`a patch inserting at a ${anchor} anchor stops before fetch`, async (t) => {
    const server = barkpark(t)
    for (const path of ['_type[0]', 'title[-1]', 'body.blocks[0]']) {
      const write = {patch: {id: 'trip', type: 'note', insert: {[anchor]: path, items: ['task']}}}
      assert.equal((await mutate([write])).status, 400, JSON.stringify(write))
    }
    assert.deepEqual(server.requests, [])
  })
}

test('transport fidelity: a hand-built patch fixture reaches fetch byte for byte, nested _key, _ref, _weak and _type values included', async (t) => {
  const server = barkpark(t)
  server.rows.push({workspace: 'barkever', project: 'default', dataset: 'fixtures', doc: {_id: 'trip', _type: 'note', _rev: 'r1', title: 'Trip'}})
  const set = {
    notebook: {_type: 'reference', _ref: 'nb-inbox'},
    links: [{_type: 'reference', _ref: 'packing', _key: 'packing', _weak: true}],
    body: {blocks: [{id: 'list-1', type: 'list', task: true, items: [{content: [{type: 'text', value: 'Pack the tent'}], checked: false}]}]},
    by: 'dev-board',
  }
  const write = {patch: {id: 'trip', type: 'note', set, unset: ['trashed'], ifRevisionID: 'r1'}}
  assert.equal((await mutate([write])).status, 200)
  assert.deepEqual(server.sent, [[write]])
  assert.deepEqual(server.rows.map((r) => r.doc._type), ['note'])
})

function seeded(t: TestContext, revs: Record<string, unknown>) {
  const server = barkpark(t)
  const device = newDevice('dev-held')
  use(device)
  const calls: unknown[][] = []
  answer({mutate: (ms, signal) => (calls.push(ms), mutate(ms, signal)), docs: docsById, manifest})
  for (const [id, rev] of Object.entries(revs)) {
    const doc = {_id: id, _type: 'note', _rev: rev, title: 'Old', tags: [], links: [], body: {blocks: []}} as unknown as ServerDoc
    server.rows.push({workspace: 'barkever', project: 'default', dataset: 'fixtures', doc})
    device.stores.notes.set(id, doc)
    device.stores.rows.set(id, {id, rev})
  }
  return {server, device, calls}
}

test('a write the sync gate refuses is held, kept and shown until the note changes again', async (t) => {
  const {server, device, calls} = seeded(t, {healthy: 'r1', broken: 7})
  await editTitle('healthy', 'Old', 'Fresh')
  await editTitle('broken', 'Old', 'Kept')
  assert.equal(await push(), undefined)

  assert.equal(server.rows.find((r) => r.doc._id === 'healthy')?.doc.title, 'Fresh')
  assert.equal(device.stores.outbox.has('healthy'), false)
  const held = device.stores.outbox.get('broken') as {failed?: {n: number; retryAt: number; why: string}}
  assert.deepEqual(held.failed, {n: 1, retryAt: Infinity, why: '400 Barkever sync writes only notes and notebooks.'})
  assert.equal((device.stores.notes.get('broken') as ServerDoc).title, 'Kept')
  assert.equal(server.rows.find((r) => r.doc._id === 'broken')?.doc.title, 'Old')

  const refused = calls.length
  const start = Date.now()
  t.mock.method(Date, 'now', () => start + 24 * 3600_000)
  assert.equal(await push(), undefined)
  assert.equal(await push(), undefined)
  assert.equal(calls.length, refused)

  await editTitle('broken', 'Kept', 'Kept again')
  assert.equal((device.stores.outbox.get('broken') as {failed?: unknown}).failed, undefined)
  await push()
  assert.equal(calls.length, refused + 1)
  const [{patch}] = calls.at(-1) as {patch: {id: string; set: {title: string}; ifRevisionID: unknown}}[]
  assert.deepEqual([patch.id, patch.set.title, patch.ifRevisionID], ['broken', 'Kept again', 7])
})

test('an empty cached revision is sent to Barkpark as staging sends it, not refused', async (t) => {
  const {server, device} = seeded(t, {blank: ''})
  device.stores.notes.set('blank', {...device.stores.notes.get('blank') as object, _rev: 'r0'})
  device.stores.outbox.set('blank', {id: 'blank', v: 1, at: 0, base: {...device.stores.notes.get('blank') as object, _rev: ''}})
  device.stores.notes.set('blank', {...device.stores.notes.get('blank') as object, title: 'Filled'})
  await push()
  assert.deepEqual(server.sent.map((ms) => (ms as {patch: {ifRevisionID: string; set: {title: string}}}[]).map((m) => [m.patch.ifRevisionID, m.patch.set.title])), [[['', 'Filled']]])
})
