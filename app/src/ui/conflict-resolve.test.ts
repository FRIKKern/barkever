import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {register} from 'tsx/esm/api'
import {newDevice, use} from '../chaos/fake-db.ts'
import type {Conflict, Note} from '../lib/model.ts'
import type {NoteDoc} from '../replica/note.ts'

const unregister = register()
const {resolve} = await import('./ConflictView.tsx')
await unregister()

// The real write behind Keep and Dismiss, on a fake replica: it must tell "this press removed it" apart from
// "it was already gone", or the kept-versions status line says Kept for a version another device resolved.
const AT = '2026-12-01T09:30:00Z'
const held: Conflict = {_key: 'a', by: 'dev-x', at: AT, title: 'Theirs', clash: ['title']}
const shown: Note = {id: 'n1', title: 'Mine', notebook: null, tags: [], blocks: [], links: [], updatedAt: AT, rev: 'r1', conflicts: [held], gen: 0}
const doc = (conflicts: Conflict[]): NoteDoc => ({_id: 'n1', _type: 'note', _rev: 'r1', title: 'Mine', tags: [], links: [], body: {blocks: []}, conflicts})

for (const kind of ['keep', 'dismiss'] as const) {
  test(`${kind}: true when this press removed the version, false when it was already gone`, async () => {
    const d = newDevice('dev-me')
    use(d)
    d.stores.notes.set('n1', doc([held]))
    assert.equal(await resolve(kind, shown, held), true)
    d.stores.notes.set('n1', doc([]))
    assert.equal(await resolve(kind, shown, held), false)
  })
}
