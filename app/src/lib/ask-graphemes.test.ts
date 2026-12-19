import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NOTE_CHARS, asked} from './ask.ts'
import type {Note} from './model.ts'

const note = (text: string): Note => ({id: 'n', title: 'T', notebook: null, tags: [], blocks: [{id: 'p', type: 'paragraph', text}], links: [], updatedAt: '2026-01-01', rev: '', conflicts: [], gen: 0})

// What Ask sends after the run of x that fills the note up to `lead`.
function tailSent(lead: number, tail: string): string {
  const text = asked(note(`${'x'.repeat(lead)}${tail} more`)).text
  assert.ok(text.length <= NOTE_CHARS)
  assert.equal(text.slice(0, lead), 'x'.repeat(lead))
  return text.slice(lead)
}

test('the note character cap never sends half a flag, a toneless or split ZWJ emoji, or a letter without its accent', () => {
  // A flag is two regional letters: cut between them, Ask sends a lone letter, not the flag.
  assert.equal(tailSent(NOTE_CHARS - 2, '🇳🇴'), '')
  // A skin tone belongs to the emoji before it.
  assert.equal(tailSent(NOTE_CHARS - 2, '👍🏽'), '')
  // A ZWJ emoji is one picture: cut after the joiner, Ask sends a woman and a dangling joiner.
  assert.equal(tailSent(NOTE_CHARS - 2, '👩‍💻'), '')
  // A decomposed accent rides on its letter.
  assert.equal(tailSent(NOTE_CHARS - 1, 'é'), '')
})

test('a character that ends right at the cap is still sent, and the cap still holds', () => {
  assert.equal(tailSent(NOTE_CHARS - 4, '🇳🇴'), '🇳🇴')
  assert.equal(tailSent(NOTE_CHARS - 2, 'é'), 'é')
  assert.equal(tailSent(NOTE_CHARS - 1, '🧭'), '')
  assert.equal(asked(note('x'.repeat(NOTE_CHARS + 50))).text.length, NOTE_CHARS)
  assert.equal(asked(note('short')).text, 'short')
})
