import {test} from 'node:test'
import assert from 'node:assert/strict'
import {linkCandidates} from './link-pick.ts'
import {readImport, type Picked} from './markdown-import.ts'
import type {Note} from './model.ts'

const note = (id: string, title: string): Note => ({id, title, notebook: 'nb', tags: [], blocks: [], links: [], updatedAt: '2026-11-01', rev: 'r', conflicts: [], gen: 0})
const utf8 = (s: string) => new TextEncoder().encode(s)
const file = (name: string, text: string): Picked => ({name, size: utf8(text).length, bytes: async () => utf8(text)})

// The link picker reads a run of spaces, a tab or a no-break space (as macOS types with Option-Space) in a title as one
// space, so an imported [[link]] that differs from the title only in its spacing finds that note too.
test('an imported link finds its note when the title and the link differ only in spacing', async () => {
  const notes = [note('boat', 'Boat plan'), note('tide', 'Tide  table')]
  const typed = (q: string) => linkCandidates(notes, 'x', q, () => '')[0]?.id
  assert.deepEqual([typed('Boat plan'), typed('Tide table')], ['boat', 'tide'])
  let k = 0
  const {ready} = await readImport(
    [file('Links.md', '# Links\n\n[[Boat plan]], [[Tide table]] and [[Rope\tlist]].'), file('Rope  list.md', 'Body')],
    notes,
    () => `note-${++k}`,
  )
  const links = ready[0].blocks[0].content!.filter((x) => x.type === 'wikilink')
  assert.deepEqual(
    links.map((x) => [x.target, x.docId]),
    [
      ['Boat plan', 'boat'],
      ['Tide table', 'tide'],
      ['Rope\tlist', 'note-2'],
    ],
  )
})
