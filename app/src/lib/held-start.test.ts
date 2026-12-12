import {test} from 'node:test'
import assert from 'node:assert/strict'
import {heldBlocks} from './canvas-focus.ts'

// A numbered list typed before the editor loads keeps the number it starts at, 0 included (markdown-in.ts and
// listStart in model.ts keep 0 too). Bullets and checklists carry no start.
test('a numbered list typed from 0 is saved as starting at 0, from 1 with no start, from 3 at 3', () => {
  const lists = (held: string) => heldBlocks(held, []).filter((b) => b.type === 'list').map((b) => [b.ordered, b.start])
  assert.deepEqual(lists('0. zero\n1. one'), [[true, 0]])
  assert.deepEqual(lists('1. one\n2. two'), [[true, undefined]])
  assert.deepEqual(lists('3. three'), [[true, 3]])
  assert.deepEqual(lists('- milk\n- [ ] eggs'), [[false, undefined], [false, undefined]])
})
