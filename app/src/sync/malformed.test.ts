import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {board} from '../lib/board.ts'
import {toNote} from '../lib/note-docs.ts'
import {shelve} from '../lib/notebooks.ts'
import type {Entry} from '../replica/db.ts'
import type {NoteDoc} from '../replica/note.ts'
import type {ServerDoc} from '../server/sync.ts'
import type {Frame} from './stream.ts'

const {check, refetch} = await import('./check.ts')
const {push} = await import('./push.ts')
const {openFeed} = await import('./feed.ts')
const {editBody, editTitle, keepVersion, moveNote, ReadOnlyNote, retag, tick, trashNote} = await import('../replica/local.ts')

const AT = '2026-12-10T00:00:00Z'
const text = (value: string) => ({type: 'text', value})
const blocks = [
  {id: 'p1', type: 'paragraph', content: [text('Rope')]},
  {id: 't1', type: 'list', task: true, items: [{content: [text('Coil')], checked: false}]},
]
const server = (fields: Record<string, unknown> = {}, _rev = 'r1') =>
  ({_id: 'n1', _type: 'note', _rev, _updatedAt: AT, title: 'Pier', notebook: {_ref: 'nb-work'}, tags: ['harbor'], links: [], body: {blocks}, ...fields} as unknown as ServerDoc)

type Patch = {set?: Record<string, unknown>; unset?: string[]; ifRevisionID: string}
type Sent = {create?: Record<string, unknown>; patch?: Patch; delete?: object}

function serve(doc: ServerDoc) {
  const sent: Sent[] = []
  let at = doc
  answer({
    manifest: async () => ({note: [{id: at._id, rev: at._rev}], notebook: []}),
    docs: async (type) => (type === 'note' ? [at] : []),
    mutate: async (ms) => {
      sent.push(...(ms as Sent[]))
      const docs = (ms as Sent[]).map(({patch}) => (at = {...at, ...patch?.set, _rev: `${at._rev}+`} as ServerDoc))
      return {status: 200, docs}
    },
  })
  return {sent, now: () => at, set: (next: ServerDoc) => void (at = next)}
}

async function device(doc: ServerDoc) {
  const d = newDevice('dev-me')
  use(d)
  const remote = serve(doc)
  await check()
  return {d, remote, note: () => d.stores.notes.get('n1') as NoteDoc & {_gen?: number}}
}

const notArrays = {body: {blocks: [{id: 'p0', type: 'paragraph', content: 'x'}, ...blocks]}}
const box = (n: NoteDoc) => board([toNote(n)], shelve([]), () => undefined).columns[0].cards[0].tasks[0].box

const refused: [string, Record<string, unknown>, (n: NoteDoc) => Promise<unknown>][] = [
  ['rename with a numeric title', {title: 42}, () => editTitle('n1', '', 'Renamed')],
  ['retag with a tag that is a number', {tags: ['harbor', 42]}, () => retag('n1', [], ['dock'])],
  ['move with a notebook reference that is a number', {notebook: {_ref: 42}}, () => moveNote('n1', null, 'nb-home')],
  ['trash with a trashed time that is a number', {trashed: 42}, () => trashNote('n1')],
  ['body edit with content that is not an array', notArrays, (n) => editBody('n1', n.body!.blocks, [...n.body!.blocks, {id: 'p9', type: 'paragraph', content: [text('More')]}])],
  ['tick with content that is not an array', notArrays, (n) => tick('n1', box(n))],
  ['body edit with a block that is null', {body: {blocks: [null]}}, () => editBody('n1', [], [{id: 'p9', type: 'paragraph', content: [text('More')]}])],
  ['body edit that adds a link with links that are not references', {links: [null]}, (n) => editBody('n1', n.body!.blocks, [{id: 'p9', type: 'paragraph', content: [{type: 'wikilink', docId: 'n2', children: [text('n2')]}]}])],
  ['keeping a title version with a numeric title', {title: 42, conflicts: [{_key: 'copy1', at: AT, by: 'other', title: 'Older', clash: ['title']}]}, (n) => keepVersion('n1', 'copy1', {title: '', body: n.body})],
  ['retag with a writer that is a number', {by: 42}, () => retag('n1', [], ['dock'])],
  ['rename with links that are not references', {links: [null]}, () => editTitle('n1', 'Pier', 'Renamed')],
  ['trash with conflicts that are not a list', {conflicts: {}}, () => trashNote('n1')],
]

for (const [name, bad, write] of refused) {
  test(`a ${name} is refused, changes nothing here and sends nothing to Barkpark`, async () => {
    const {d, remote, note} = await device(server(bad))
    const before = structuredClone(note())
    assert.ok(before._raw)

    await assert.rejects(write(before), ReadOnlyNote)
    await push()
    assert.deepEqual(note(), before)
    assert.equal(d.stores.outbox.size, 0)
    assert.deepEqual(remote.sent, [])
  })
}

test('a write to a field that reads still syncs, and never carries the field Barkpark sent malformed', async (t) => {
  const writes: [string, () => Promise<unknown>, string][] = [
    ['retag', () => retag('n1', ['harbor'], ['harbor', 'dock']), 'tags'],
    ['move', () => moveNote('n1', 'nb-work', 'nb-home'), 'notebook'],
    ['trash', () => trashNote('n1'), 'trashed'],
    ['body edit', () => editBody('n1', blocks, [...blocks, {id: 'p9', type: 'paragraph', content: [text('More')]}]), 'body'],
  ]
  for (const [name, write, field] of writes) await t.test(name, async () => {
    const {d, remote, note} = await device(server({title: 42}))
    await write()
    await push()
    assert.equal(remote.sent.length, 1)
    const {set, unset} = remote.sent[0].patch!
    assert.ok(field in set!, JSON.stringify(set))
    assert.equal('title' in set!, false)
    assert.equal(unset?.includes('title') ?? false, false)
    assert.equal(remote.now().title, 42)
    assert.equal(d.stores.outbox.size, 0)
    assert.deepEqual(note()._raw, {title: 42})
  })
})

test('push holds a queued edit that changes only malformed fields, and sends nothing for it', async (t) => {
  const cases: [string, (n: NoteDoc) => {note: NoteDoc; entry: Entry}][] = [
    ['set', (n) => ({note: {...n, title: 'Sneaky'}, entry: {id: 'n1', base: n, v: 1, at: 0}})],
    ['unset', (n) => ({note: {...n, body: undefined}, entry: {id: 'n1', base: n, v: 1, at: 0}})],
  ]
  for (const [name, plant] of cases) await t.test(name, async () => {
    const {d, remote, note} = await device(server({title: 42, ...notArrays}))
    const planted = plant(note())
    d.stores.notes.set('n1', planted.note)
    d.stores.outbox.set('n1', planted.entry)

    assert.equal(await push(), undefined)
    assert.deepEqual(remote.sent, [])
    assert.deepEqual(note(), planted.note)
    const held = d.stores.outbox.get('n1') as Entry
    assert.equal(held.failed?.retryAt, Infinity)
    assert.match(held.failed?.why ?? '', /could not be read/)
  })
})

test('a queued create never carries a field Barkpark sent malformed', async () => {
  const {d, remote, note} = await device(server({title: 42, ...notArrays}))
  d.stores.notes.set('n1', {...note(), title: 'Sneaky', tags: ['dock']})
  d.stores.outbox.set('n1', {id: 'n1', base: null, v: 1, at: 0})
  remote.sent.length = 0
  await push()
  assert.deepEqual(Object.keys(remote.sent[0].create ?? {}).sort(), ['_id', '_type', 'by', 'links', 'notebook', 'tags'])
})

test('a rename that meets a malformed title from Barkpark is held, then sent once Barkpark sends a title that reads', async () => {
  const {d, remote, note} = await device(server())
  await editTitle('n1', 'Pier', 'Local')
  remote.set(server({title: 42}, 'r2'))
  await refetch([['n1', 'note']])
  assert.deepEqual([note().title, note()._raw], ['Local', {title: 42}])

  await push()
  assert.equal(remote.sent.length, 0)
  assert.equal((d.stores.outbox.get('n1') as Entry).failed?.retryAt, Infinity)

  remote.set(server({title: 'Server'}, 'r3'))
  await refetch([['n1', 'note']])
  assert.equal(note()._raw, undefined)
  await push()
  assert.equal(remote.sent.length, 1)
  assert.equal(remote.sent[0].patch?.set?.title, 'Local')
  assert.equal(remote.sent[0].patch?.ifRevisionID, 'r3')
})

test('only a version from Barkpark that reads clears the malformed flag: not a local edit, a write reply, or another malformed version', async () => {
  const {remote, note} = await device(server({title: 42}))
  const flagged = () => Object.keys(note()._raw ?? {})

  await retag('n1', ['harbor'], ['harbor', 'dock'])
  assert.deepEqual(flagged(), ['title'])
  await push()
  assert.deepEqual([remote.sent.length, flagged()], [1, ['title']])

  const feed = await openFeed(() => assert.fail('a frame was suspect'))
  const frame = (eventId: number, doc: ServerDoc, previousRev: string): Frame => ({eventId, mutation: 'update', type: 'note', documentId: 'n1', rev: doc._rev, previousRev, result: doc})
  const stillBad = server({title: 43, tags: ['harbor', 'dock']}, 'r3')
  await feed.onFrame(frame(1, stillBad, note()._rev!))
  assert.deepEqual(note()._raw, {title: 43})
  assert.equal(note().title, undefined)

  await feed.onFrame(frame(2, server({title: 'Readable', tags: ['harbor', 'dock']}, 'r4'), 'r3'))
  await feed.close()
  assert.equal(note()._raw, undefined)
  assert.deepEqual(toNote(note()).title, 'Readable')
})
