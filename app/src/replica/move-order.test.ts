import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import {barkpark} from '../chaos/server.ts'
import {para} from '../chaos/edits.ts'
import type {LocalNote} from './db.ts'
import type {NoteDoc} from './note.ts'

const {moveNote} = await import('./local.ts')
const {push} = await import('../sync/push.ts')
const {casOn, settle} = await import('./settle.ts')

const ID = 'n1'
const ref = (_ref: string) => ({_type: 'reference', _ref})
const start: NoteDoc = {_id: ID, _type: 'note', title: 'Base', tags: [], notebook: ref('inbox'), body: {blocks: [para('p1', 'Base words')]}}

function desk() {
  const server = barkpark(start, () => {})
  const device = newDevice('device-a')
  use(device)
  answer({mutate: async (ms) => server.mutate(ms, 'device-a'), docs: async () => [server.doc as never], manifest: async () => ({note: [], notebook: []})})
  const local = () => device.stores.notes.get(ID) as LocalNote
  return {server, local, sync: () => settle('note', ID, server.doc, casOn(local()?._rev))}
}

test('a move answers with the gen it was stored at; only a change from elsewhere raises it, so a move back to the old notebook is newer', async () => {
  const {server, local, sync} = desk()
  await sync()
  const landed = await moveNote(ID, 'inbox', 'home')
  assert.equal(landed, local()._gen ?? 0)
  await push()
  assert.equal(local()._gen ?? 0, landed, 'the answer to this device’s own move is not newer than it')
  assert.equal(await moveNote(ID, 'home', 'home'), landed, 'a move to where the note already is still answers')

  server.raw((n) => ({...n, notebook: ref('inbox')}))
  await sync()
  assert.equal(local().notebook?._ref, 'inbox')
  assert.ok((local()._gen ?? 0) > landed!)
})

test('a move of a note that is not on this device answers nothing', async () => {
  desk()
  assert.equal(await moveNote('gone', 'inbox', 'home'), undefined)
})
