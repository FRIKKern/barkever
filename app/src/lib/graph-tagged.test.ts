import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexLinks} from './links.ts'
import {layoutGraph} from './graph-layout.ts'
import type {Note} from './model.ts'

const note = (id: string, links: string[] = [], tags: string[] = []): Note => ({id, title: id, notebook: 'nb', tags, blocks: [], links, updatedAt: '', rev: '', conflicts: [], gen: 0})

// The graph skips tag-mates it already draws further out, so it must look past them for the ones it does not.
// Here six notes two links away share the tag and rank first; two unlinked tag-mates still belong above and below.
test('same-tag notes still show when the best tag-mates are already drawn two links away', () => {
  const far = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6']
  const l = indexLinks({
    notebooks: [],
    notes: [
      note('c', ['r1', 'r2'], ['x']),
      note('r1', ['d1', 'd2', 'd3']),
      note('r2', ['d4', 'd5', 'd6']),
      ...far.map((id) => note(id, [], ['x'])),
      note('e1', [], ['x']),
      note('e2', [], ['x']),
    ],
  })
  const g = layoutGraph('c', l)
  for (const id of far) assert.equal(g.nodes.find((n) => n.key === id)?.kind, 'd2', id)
  assert.deepEqual(
    g.nodes.filter((n) => n.kind === 'tagged').map((n) => n.id),
    ['e1', 'e2'],
  )
  assert.equal(new Set(g.nodes.map((n) => n.key)).size, g.nodes.length)
})
