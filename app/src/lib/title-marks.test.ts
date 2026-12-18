import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'

const read = (fallback = 'From file'): Read => {
  let n = 0
  return {fallback, id: () => `b${++n}`, resolve: () => undefined}
}
const titleOf = (md: string) => fromMarkdown(md, read()).title

// A note title is plain words. A file from another app may set its title heading in Markdown marks, and those marks
// shape the words rather than being part of them, as they are in the body.
test('a title heading written with Markdown marks comes in as its words, without the marks', () => {
  assert.equal(titleOf('# My *favourite* recipes\n\nSoup'), 'My favourite recipes')
  assert.equal(titleOf('# **Weekly** sync\n'), 'Weekly sync')
  assert.equal(titleOf('# ~~Old~~ new plan\n'), 'Old new plan')
  assert.equal(titleOf('# The `parse()` notes\n'), 'The parse() notes')
  assert.equal(titleOf('# Trip to [Bergen](https://example.com/bergen)\n'), 'Trip to Bergen')
  assert.equal(titleOf('# About [[Boat plan]]\n'), 'About Boat plan')
  assert.equal(titleOf('# About [[Boat plan|the boat]]\n'), 'About the boat')
})

test('escaped marks, and marks Markdown leaves alone, stay in the title as typed', () => {
  assert.equal(titleOf('# \\*draft\\*\n'), '*draft*')
  assert.equal(titleOf('# C\\#\n'), 'C#')
  assert.equal(titleOf('# snake_case_name\n'), 'snake_case_name')
  assert.equal(titleOf('# 2 * 3 * 4\n'), '2 * 3 * 4')
  assert.equal(titleOf('# Q&A: what?\n'), 'Q&A: what?')
})
