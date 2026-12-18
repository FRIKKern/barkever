import {test} from 'node:test'
import assert from 'node:assert/strict'
import {heldBlocks} from './canvas-focus.ts'
import {summary} from './board.ts'
import type {Block} from './model.ts'

const items = (b: Block) => b.items?.map((it) => (typeof it === 'object' && !Array.isArray(it) ? [it.content?.map((c) => c.value).join(''), it.checked] : it))

// The Tasks board tells people to start a line with [ ] and a space, so a line typed that way before the editor
// loads is a checklist line too, not the words "[ ] milk", with or without a bullet in front.
test('a line typed before the editor loads as [ ] and a space is saved as a checklist line', () => {
  assert.match(summary({columns: [], open: 0, done: 0, lists: 0}), /Start a line in a note with \[ \] and a space/)
  const blocks = heldBlocks('Shopping\n[ ] milk\n[x] bread\n- [X] eggs\n[ ]not a box', [])
  assert.deepEqual(blocks.map((b) => [b.type, b.task]), [['paragraph', undefined], ['list', true], ['paragraph', undefined]])
  assert.deepEqual(items(blocks[1]), [['milk', false], ['bread', true], ['eggs', true]])
  assert.equal(blocks[2].content?.[0].value, '[ ]not a box')
})
