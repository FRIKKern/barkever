import {test} from 'node:test'
import assert from 'node:assert/strict'
import {linkCandidates, PICKS} from './link-pick.ts'
import type {Note} from './model.ts'

const note = (id: string, title: string, updatedAt: string): Note => ({id, title, notebook: null, tags: [], blocks: [], links: [], updatedAt, rev: '', conflicts: [], gen: 0})
const newer = (title: string) => Array.from({length: PICKS}, (_, i) => note(`n${i}`, `${title} ${i}`, `2026-10-${String(i + 10).padStart(2, '0')}`))
const ids = (notes: Note[], query: string) => linkCandidates(notes, 'x', query, () => '').map((c) => c.id)

// The picker reads a typed # off the front, as search and the palette do, so #garden finds Garden. A title that is
// all of what was typed but the # is that title typed whole: it ranks first, as the palette ranks it, and newer titles
// that only start with it never push it off the list.
test('a title typed whole after a # ranks first, ahead of newer titles that start with it', () => {
  for (const [title, query] of [['Garden', '#garden'], ['Garden plan', '#Garden plan'], ['Tide gauge', '  #tide   gauge ']]) {
    const got = ids([note('whole', title, '2026-09-01'), ...newer(title)], query)
    assert.equal(got[0], 'whole', query)
    assert.equal(got.length, PICKS, query)
  }
})

test('a title that holds the typed # itself still ranks ahead of the one without it', () => {
  const notes = [note('bare', 'Garden', '2026-10-02'), note('hashed', '#garden', '2026-09-01'), ...newer('Garden')]
  assert.deepEqual(ids(notes, '#garden').slice(0, 2), ['hashed', 'bare'])
})
