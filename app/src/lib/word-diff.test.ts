import {test} from 'node:test'
import assert from 'node:assert/strict'
import {wordDiff} from './word-diff.ts'

const marked = (a: string, b: string) => wordDiff(a, b).map((p) => (p.kind === 'same' ? p.text : p.kind === 'del' ? `[-${p.text}-]` : `{+${p.text}+}`)).join(' ')

test('a word diff marks what went and what came, in reading order, and joins runs', () => {
  assert.equal(marked('Goals for the Harbor site redesign: one clear call.', 'Goals for the Harbor redesign: one call.'), 'Goals for the Harbor [-site-] redesign: one [-clear-] call.')
  assert.equal(marked('Owner: Ola. Deadline end of quarter.', 'Owner: Ola. Due end of quarter.'), 'Owner: Ola. [-Deadline-] {+Due+} end of quarter.')
  assert.equal(marked('a b c', 'x y'), '[-a b c-] {+x y+}')
  assert.equal(marked('same  text', 'same text'), 'same text')
  assert.equal(marked('', 'new words'), '{+new words+}')
  assert.equal(marked('old words', ''), '[-old words-]')
  assert.equal(marked('a b', 'x a b'), '{+x+} a b')
  assert.equal(marked('x a b', 'a b'), '[-x-] a b')
})

test('large rewrites keep their shared ends and bound the work spent matching the middle', () => {
  const before = `start ${'old bridge '.repeat(600)}end`
  const after = `start ${'new bridge '.repeat(600)}end`
  assert.deepEqual(wordDiff(before, after), [
    {kind: 'same', text: 'start'},
    {kind: 'del', text: 'old bridge '.repeat(599) + 'old'},
    {kind: 'ins', text: 'new bridge '.repeat(599) + 'new'},
    {kind: 'same', text: 'bridge end'},
  ])
})

test('a small change in a long block still has a precise word diff', () => {
  const prefix = 'early '.repeat(600).trim()
  const suffix = 'late '.repeat(600).trim()
  assert.deepEqual(wordDiff(`${prefix} old ${suffix}`, `${prefix} new ${suffix}`), [
    {kind: 'same', text: prefix}, {kind: 'del', text: 'old'}, {kind: 'ins', text: 'new'}, {kind: 'same', text: suffix},
  ])
})
