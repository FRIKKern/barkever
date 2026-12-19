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

test('a clipped label never ends inside a flag, a ZWJ emoji, a skin tone or an accented letter', () => {
  const letters = (s: string) => [...new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(s)].map((g) => g.segment)
  const keepsLetters = (title: string, shown: string) => {
    const kept = letters(shown.replace(/…$/, ''))
    assert.deepEqual(kept, letters(title).slice(0, kept.length), `${JSON.stringify(shown)} breaks a character of ${JSON.stringify(title)}`)
  }
  const titles = ['Trip 🇳🇴🇸🇪', 'Mum 👩‍👧 day', 'Hi 👋🏽 there', 'Trip 🏔️🏔️ notes', 'Café au lait']
  for (const title of titles) {
    for (let max = 1; max <= title.length; max++) keepsLetters(title, clip(title, max))
    for (let max = 2; max <= 8; max++) wrapLabel(title, max).forEach((l) => keepsLetters(title.slice(title.indexOf(l.replace(/…$/, ''))), l))
  }
  assert.equal(clip('Trip 🇳🇴🇸🇪', 12), 'Trip 🇳🇴…')
  assert.equal(clip('Mum 👩‍👧 day', 8), 'Mum…')
  assert.equal(clip('Hi 👋🏽 there', 6), 'Hi…')
  assert.equal(clip('Café au lait', 5), 'Caf…')
  assert.deepEqual(wrapLabel('🇳🇴🇸🇪🇩🇰', 7), ['🇳🇴…'])
  assert.equal(clip('ab😀cd', 4), 'ab…')
})
