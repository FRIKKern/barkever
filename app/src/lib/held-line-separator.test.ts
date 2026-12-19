import {test} from 'node:test'
import assert from 'node:assert/strict'
import {heldBlocks} from './canvas-focus.ts'
import type {Block} from './model.ts'

// Some Mac apps write a line break inside a paragraph as U+2028 (line-separator.test.ts), so text pasted into the
// held box before the editor loads can carry one inside a line. The line keeps its list or checklist shape.
const LS = ' '
const PS = ' '

const items = (b: Block) => b.items?.map((it) => (typeof it === 'object' && !Array.isArray(it) ? [it.content?.map((c) => c.value).join(''), it.checked] : it))

test('a checklist line holding a line separator is saved as a checklist line with its tick', () => {
  const [list] = heldBlocks(`- [x] Call the harbour${LS}about the mooring\n[ ] Paint the hull${PS}twice`, [])
  assert.equal(list.type, 'list')
  assert.equal(list.task, true)
  assert.deepEqual(items(list), [
    [`Call the harbour${LS}about the mooring`, true],
    [`Paint the hull${PS}twice`, false],
  ])
})

test('a bullet or numbered line holding a line separator stays a list item, numbered from where it starts', () => {
  const [bullets, numbers] = heldBlocks(`- Buy rope${LS}and chain\n- Oil the hinge\nShed\n3. Lock the shed${LS}before dark`, []).filter((b) => b.type === 'list')
  assert.deepEqual([bullets.ordered, items(bullets)], [false, [[`Buy rope${LS}and chain`, undefined], ['Oil the hinge', undefined]]])
  assert.deepEqual([numbers.ordered, numbers.start, items(numbers)], [true, 3, [[`Lock the shed${LS}before dark`, undefined]]])
})
