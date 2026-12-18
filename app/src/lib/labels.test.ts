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

test('a wrapped graph label clipped at an emoji and cut short ends in one ellipsis', () => {
  assert.deepEqual(wrapLabel('aaa ab😀cd x', 4), ['aaa', 'ab…'])
  assert.deepEqual(wrapLabel('ab😀cd x y', 4, 1), ['ab…'])
  assert.deepEqual(wrapLabel('abcdef x', 4, 1), ['abc…'])
  assert.deepEqual(wrapLabel('abc de fg', 5, 1), ['abc…'])
  for (let max = 2; max <= 8; max++) for (const l of wrapLabel('a😀😀😀😀 b😀😀😀😀 c😀😀😀😀 d', max)) assert.ok(!l.includes('……'), JSON.stringify(l))
})
