import '../chaos/hooks.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {board} from '../lib/board.ts'
import {blockText} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import {toNote} from '../lib/note-docs.ts'
import type {ServerDoc} from '../server/sync.ts'
import type {Entry} from './db.ts'
import type {NoteDoc} from './note.ts'

const {db} = await import('./db.ts')
const {jot, jotted} = await import('./journal.ts')
const {dismissVersion, editBody, editTitle, keepVersion, moveNote, ReadOnlyNote, replayJournal, restoreNote, retag, tick, trashNote} = await import('./local.ts')
const {refetch} = await import('../sync/check.ts')
const {mutationFor, push} = await import('../sync/push.ts')

const AT = '2026-12-10T00:00:00Z'
const REAL = {format: 'v2', runs: ['REAL USER WORDS']}
const text = (value: string) => ({type: 'text', value})
const other = (words: string) => ({id: 'other', type: 'paragraph', content: [text(words)]})
const rawBody = () => ({blocks: [
  {id: 'real', type: 'paragraph', content: REAL},
  other('Other line'),
  {id: 'list', type: 'list', task: true, items: [{content: [text('Check the tide')], checked: false}]},
]})
const row = (): ServerDoc => ({
  _id: 'n1', _type: 'note', _rev: 'r1', _updatedAt: AT, title: 'Harbor log', tags: [], links: [], notebook: {_ref: 'nb'}, body: rawBody(),
  conflicts: [{_key: 'copy1', at: AT, by: 'B', clash: ['body:other'], body: {blocks: [other('Their other line')]}}],
} as ServerDoc)

type Mutation = {create?: object; patch?: {set: Record<string, unknown>; unset?: string[]}}

function server(first: ServerDoc) {
  const sent: Mutation[] = []
  let doc = structuredClone(first)
  answer({
    manifest: async () => ({note: [{id: doc._id, rev: doc._rev}], notebook: []}),
    docs: async () => [structuredClone(doc)],
    mutate: async (ms) => {
      sent.push(...(ms as Mutation[]))
      const docs = (ms as Mutation[]).map(({patch}) => {
        doc = {...doc, ...patch!.set, _rev: `r${Number(doc._rev.slice(1)) + 1}`} as ServerDoc
        for (const f of patch!.unset ?? []) delete doc[f]
        return structuredClone(doc)
      })
      return {status: 200, docs}
    },
  })
  return {sent, now: () => doc, fix: (next: ServerDoc) => void (doc = next)}
}

const setsBody = (sent: Mutation[]) => sent.some((m) => !!m.create || (!!m.patch && 'body' in m.patch.set))
const here = async () => (await (await db()).get('notes', 'n1')) as NoteDoc

async function unreadableHere() {
  use(newDevice('dev-me'))
  const remote = server(row())
  await refetch([['n1', 'note']])
  return remote
}

async function pushedNoBody(remote: ReturnType<typeof server>) {
  await push()
  assert.equal(setsBody(remote.sent), false, JSON.stringify(remote.sent))
  assert.deepEqual(remote.now().body, rawBody())
  assert.deepEqual((await here())._raw, {body: rawBody()})
}

test('refetch keeps the raw body of a note it could not read next to the copy it shows, and the note reads as unreadable', async () => {
  await unreadableHere()
  const n = await here()
  assert.deepEqual(n._raw, {body: rawBody()})
  assert.deepEqual(n.body?.blocks[0], {id: 'real', type: 'paragraph', content: []})
  assert.deepEqual(n.body?.blocks.map(blockText), ['', 'Other line', 'Check the tide'])
  assert.deepEqual(toNote(n).unreadable, ['body'])
})

test('autosave: editing another block of a note refetched unreadable is refused, and no push sends set.body over the real words', async () => {
  const remote = await unreadableHere()
  const blocks = (await here()).body!.blocks
  await assert.rejects(editBody('n1', blocks, [blocks[0], other('Typed over'), blocks[2]]), ReadOnlyNote)
  await pushedNoBody(remote)
  assert.equal((await (await db()).get('outbox', 'n1')), undefined)
})

test('AI accept, which saves through editBody, is refused on an unreadable note, and no push sends set.body', async () => {
  const remote = await unreadableHere()
  const blocks = (await here()).body!.blocks
  await assert.rejects(editBody('n1', blocks, [other('The AI rewrite')]), ReadOnlyNote)
  await pushedNoBody(remote)
})

test('a task tick on an unreadable note is refused, and no push sends set.body', async () => {
  const remote = await unreadableHere()
  const {box} = board([toNote(await here())], shelve([{id: 'nb', name: 'Work', parent: null}]), () => undefined).columns.flatMap((c) => c.cards).flatMap((c) => c.tasks)[0]
  await assert.rejects(tick('n1', box), ReadOnlyNote)
  await pushedNoBody(remote)
})

test('Keep this on a version of an unreadable note is refused, and no push sends set.body', async () => {
  const remote = await unreadableHere()
  const n = await here()
  await assert.rejects(keepVersion('n1', 'copy1', {title: n.title, body: n.body}), ReadOnlyNote)
  await pushedNoBody(remote)
})

test('journal replay of words typed through withBody skips an unreadable note, keeps the words in the journal, and no push sends set.body', async () => {
  const remote = await unreadableHere()
  const blocks = (await here()).body!.blocks
  jot('n1', {base: blocks, after: [blocks[0], other('Typed offline'), blocks[2]]})
  await replayJournal()
  assert.deepEqual((await here()).body?.blocks, blocks)
  assert.ok(JSON.stringify(jotted()).includes('Typed offline'))
  await pushedNoBody(remote)
})

test('push holds the whole queued edit of an unreadable note when it changes the body, and sends nothing of it', async () => {
  const remote = await unreadableHere()
  const n = await here()
  const typed = {...n, title: 'Renamed', body: {blocks: [other('Queued before the guard')]}}
  const entry: Entry = {id: 'n1', base: n, v: 1, at: 0}
  const m = mutationFor(entry, typed) as Mutation
  assert.deepEqual(Object.keys(m.patch!.set).sort(), ['by', 'title'])
  await (await db()).put('notes', typed)
  await (await db()).put('outbox', entry)
  await pushedNoBody(remote)
  assert.deepEqual(remote.sent, [])
  assert.deepEqual((await here()).body, typed.body)
  assert.equal(((await (await db()).get('outbox', 'n1')) as Entry).failed?.retryAt, Infinity)
})

test('a rename, retag, move, trash, restore, dismissed version, refused edit or unchanged re-save never clears the unreadable mark; only Barkpark can', async () => {
  const remote = await unreadableHere()
  const blocks = (await here()).body!.blocks
  const steps: [string, () => Promise<unknown>][] = [
    ['rename', () => editTitle('n1', 'Harbor log', 'Harbor log, renamed')],
    ['retag', () => retag('n1', [], ['harbor'])],
    ['move', () => moveNote('n1', 'nb', 'nb2')],
    ['trash', () => trashNote('n1')],
    ['restore', () => restoreNote('n1')],
    ['dismiss a version', () => dismissVersion('n1', 'copy1')],
    ['refused edit', () => editBody('n1', blocks, [other('Nope')]).catch(() => undefined)],
    ['unchanged re-save', () => editBody('n1', blocks, blocks)],
  ]
  for (const [name, step] of steps) {
    await step()
    assert.deepEqual((await here())._raw, {body: rawBody()}, name)
    assert.deepEqual(toNote(await here()).unreadable, ['body'], name)
  }
  await push()
  assert.equal(setsBody(remote.sent), false)
  assert.equal(remote.now().title, 'Harbor log, renamed')
  assert.deepEqual(remote.now().tags, ['harbor'])
  assert.deepEqual(remote.now().body, rawBody())
  assert.deepEqual((await here())._raw, {body: rawBody()}, 'the reply still holds the raw body, so the mark stays')
})

test('valid content from a later refetch clears the unreadable mark and shows that content', async () => {
  const remote = await unreadableHere()
  const fixed = {...row(), _rev: 'r2', body: {blocks: [{id: 'real', type: 'paragraph', content: [text('REAL USER WORDS')]}]}} as ServerDoc
  remote.fix(fixed)
  await refetch([['n1', 'note']])
  const n = await here()
  assert.equal('_raw' in n, false)
  assert.equal(toNote(n).unreadable, undefined)
  assert.deepEqual(n.body, fixed.body)
})

test('valid content from Barkpark clears the mark even while a rename is still queued here', async () => {
  const remote = await unreadableHere()
  await editTitle('n1', 'Harbor log', 'Queued rename')
  const fixed = {...row(), _rev: 'r2', tags: ['fixed'], body: {blocks: [{id: 'real', type: 'paragraph', content: [text('REAL USER WORDS')]}]}} as ServerDoc
  remote.fix(fixed)
  await refetch([['n1', 'note']])
  const n = await here()
  assert.ok((await (await db()).get('outbox', 'n1')), 'the rename is still queued')
  assert.equal('_raw' in n, false)
  assert.equal(n.title, 'Queued rename')
  assert.deepEqual(n.body, fixed.body)
})

test('a note an earlier build stored with _rawBody stays body read-only, and push never sends set.body', async () => {
  const remote = await unreadableHere()
  const {_raw, ...n} = await here()
  await (await db()).put('notes', {...n, _rawBody: _raw!.body})
  assert.deepEqual(toNote(await here()).unreadable, ['body'])
  const blocks = n.body!.blocks
  await assert.rejects(editBody('n1', blocks, [blocks[0], other('Typed over'), blocks[2]]), ReadOnlyNote)
  await editTitle('n1', 'Harbor log', 'Renamed')
  await push()
  assert.equal(setsBody(remote.sent), false, JSON.stringify(remote.sent))
  assert.equal(remote.now().title, 'Renamed')
  assert.deepEqual(remote.now().body, rawBody())
})
