import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {barkpark} from '../chaos/server.ts'
import {para} from '../chaos/edits.ts'
import type {NoteDoc} from './note.ts'
import {sign, UNSIGNED} from './sign.ts'

const {dismissVersion, editTitle, editBody, moveNote, retag} = await import('./local.ts')
const {push} = await import('../sync/push.ts')
const {refetch} = await import('../sync/check.ts')
const {casOn, settle} = await import('./settle.ts')

const ID = 'n1'
const ME = 'device-a'
const ref = (_ref: string) => ({_type: 'reference', _ref})
const start: NoteDoc = {_id: ID, _type: 'note', title: 'Base', tags: [], notebook: ref('inbox'), body: {blocks: [para('p1', 'Base words')]}}

function desk(first = start) {
  const server = barkpark(first, () => {})
  const device = newDevice(ME)
  use(device)
  let loseReply = false
  answer({
    mutate: async (ms) => {
      const result = server.mutate(ms, ME)
      if (loseReply) {
        loseReply = false
        throw new Error('reply lost')
      }
      return result
    },
    docs: async () => [server.doc as never],
    manifest: async () => ({note: [], notebook: []}),
  })
  const local = () => device.stores.notes.get(ID) as NoteDoc
  const outbox = () => device.stores.outbox.get(ID)
  return {
    server, local, outbox,
    loseReply() { loseReply = true },
    sync: () => settle('note', ID, server.doc, casOn(local()?._rev)),
  }
}

test('a blind title/body/tag/notebook overwrite after ack keeps the acked parts and sends the copy once', async () => {
  const {server, local, outbox, sync} = desk()
  await sync()
  await editTitle(ID, 'Base', 'My title')
  await editBody(ID, start.body!.blocks, [para('p1', 'My words')])
  await retag(ID, [], ['my-tag'])
  await moveNote(ID, 'inbox', 'home')
  await push()
  const acked = server.doc
  assert.equal(acked.title, 'My title')
  assert.equal(outbox(), undefined)
  server.raw((n) => ({...n, title: 'Remote title', body: {blocks: [para('p1', 'Remote words'), para('p2', 'New block')]}, tags: [], notebook: ref('work')}))
  await sync()
  assert.equal(local().title, 'Remote title')
  assert.deepEqual(local().conflicts?.map(({title, tags, notebook, body, clash}) => ({title, tags, notebook, body, clash})), [
    {title: 'My title', tags: ['my-tag'], notebook: ref('home'), body: acked.body, clash: ['title', 'notebook', 'tags', 'body:p1']},
  ])
  await push()
  await sync()
  assert.equal(server.doc.conflicts?.length, 1)
  assert.deepEqual(local().conflicts, server.doc.conflicts)
  assert.equal(outbox(), undefined)
})

test('refetch preserves an acked title during a pending edit to another field', async () => {
  const {server, local, sync} = desk()
  await sync()
  await editTitle(ID, 'Base', 'My title')
  await push()
  await retag(ID, [], ['queued'])
  server.raw((n) => ({...n, title: 'Remote title'}))
  await refetch(new Map([[ID, 'note']]))
  assert.deepEqual([local().title, local().tags, local().conflicts?.map((c) => c.title)], ['Remote title', ['queued'], ['My title']])
  await push()
  assert.deepEqual([server.doc.title, server.doc.tags, server.doc.conflicts?.map((c) => c.title)], ['Remote title', ['queued'], ['My title']])
})

test('saving a kept copy leaves an unsigned title attributed to the remote writer', async () => {
  const {server, local, sync} = desk()
  await sync()
  await editTitle(ID, 'Base', 'My title')
  await push()

  server.raw((n) => ({...n, title: 'First remote title'}))
  await sync()
  await push()
  await editTitle(ID, 'My title', 'My title continues')

  server.raw((n) => ({...n, title: 'Second remote title'}))
  await refetch(new Map([[ID, 'note']]))
  assert.equal(local().title, 'My title continues')
  assert.deepEqual(local().conflicts?.map(({title, by}) => [title, by]), [
    ['First remote title', UNSIGNED],
    ['Second remote title', UNSIGNED],
  ])
})

test('dismissing a copy keeps the main title protected against the next blind write', async () => {
  const {server, local, sync} = desk(sign({
    ...start,
    title: 'My title',
    conflicts: [{_key: 'old', by: UNSIGNED, at: '2026-10-29T12:00:00.000Z', title: 'Old remote title', clash: ['title']}],
  }, ME))
  await sync()
  await dismissVersion(ID, 'old')
  await push()
  server.raw((n) => ({...n, title: 'New remote title'}))
  await sync()
  assert.deepEqual(local().conflicts?.map(({title, by}) => [title, by]), [['My title', ME]])
})

test('a valid signed successor or unsigned non-overlap needs no copy', async () => {
  const {server, local, outbox, sync} = desk()
  await sync()
  await editTitle(ID, 'Base', 'My title')
  await push()
  server.raw((n) => ({...n, body: {blocks: [...n.body!.blocks, para('p2', 'New block')]}}))
  await sync()
  assert.equal(local().conflicts, undefined)
  assert.equal(outbox(), undefined)
  await editTitle(ID, 'My title', 'New title')
  await push()
  server.raw((n) => sign({...n, title: 'Signed title'}, 'device-b'))
  await sync()
  assert.equal(local().title, 'Signed title')
  assert.equal(local().conflicts, undefined)
  assert.equal(outbox(), undefined)
})

test('refetch keeps a landed signed title when the reply and its frame were missed before a blind write', async () => {
  const {server, local, loseReply, sync} = desk()
  await sync()
  await editTitle(ID, 'Base', 'My title')
  loseReply()
  await assert.rejects(push(), /reply lost/)
  assert.equal(server.doc.title, 'My title')
  server.raw((n) => ({...n, title: 'Remote title'}))
  await refetch(new Map([[ID, 'note']]))
  assert.deepEqual([local().title, local().conflicts?.map((c) => c.title)], ['Remote title', ['My title']])
  await push()
  assert.deepEqual([server.doc.title, server.doc.conflicts?.map((c) => c.title)], ['Remote title', ['My title']])
})

test('a blind notebook assignment keeps the signed no-notebook value', async () => {
  const {server, local, sync} = desk({...start, notebook: undefined})
  await sync()
  await editTitle(ID, 'Base', 'My title')
  await push()
  server.raw((n) => ({...n, notebook: ref('work')}))
  await sync()
  assert.deepEqual(local().conflicts?.map((c) => [c.clash, c.notebook]), [[['notebook'], null]])
})
