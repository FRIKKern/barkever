import {test} from 'node:test'
import assert from 'node:assert/strict'
import {clip} from './labels.ts'
import {wrapLabel} from './graph-layout.ts'

const whole = (s: string) => assert.doesNotMatch(s, /\p{Cs}/u, `half a character in ${JSON.stringify(s)}`)

test('a clipped label never ends on half of an emoji', () => {
  const title = 'Trip 🏔️🏔️ notes'
  for (let max = 1; max <= title.length; max++) whole(clip(title, max))
  assert.equal(clip('ab😀cd', 4), 'ab…')
  assert.equal(clip('ab😀cd', 5), 'ab😀…')
  assert.equal(clip('abcdef', 4), 'abc…')
})

test('a wrapped graph label never ends on half of an emoji', () => {
  for (let max = 2; max <= 8; max++) {
    wrapLabel('😀😀😀😀😀😀😀😀', max).forEach(whole)
    wrapLabel('ab 😀😀😀😀😀 cd 😀😀😀😀😀 ef', max).forEach(whole)
  }
  assert.deepEqual(wrapLabel('ab😀cd', 4), ['ab…'])
})
