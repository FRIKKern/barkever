import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fromServer, type NoteDoc} from './note.ts'
import {sign, writerOf} from './sign.ts'

test('malformed writer metadata leaves a remote note unsigned', () => {
  for (const by of [42, {device: 'a'}, false, null]) {
    const note = fromServer({_id: 'n1', _type: 'note', _rev: 'r1', title: 'Harbor', by}) as NoteDoc
    assert.equal(writerOf(note), undefined)
  }
})

test('a revision round trip keeps a signature and a changed title invalidates it', () => {
  const signed = sign({_id: 'n1', _type: 'note', _rev: 'r1', title: 'Harbor'}, 'dev.1')
  assert.equal(writerOf({...signed, _rev: 'r2'}), 'dev.1')
  assert.equal(writerOf({...signed, title: 'Hill'}), undefined)
})
