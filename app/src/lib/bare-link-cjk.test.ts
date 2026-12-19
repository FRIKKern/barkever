import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import type {Inline} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const link = (href: string): Inline => ({type: 'link', href, children: [text(href)]}) as Inline
const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}
const content = (md: string) => fromMarkdown(md, read()).blocks[0].content

// Chinese and Japanese set no space round an address, so the full-width mark after it, and the words after that, run straight on.
test('a bare web address before a full-width full stop, comma or question mark links without the mark', () => {
  assert.deepEqual(content('詳細はhttps://example.com/guide。次へ'), [text('詳細は'), link('https://example.com/guide'), text('。次へ')])
  assert.deepEqual(content('见 https://example.com/a，然后 https://example.com/b、再见！'), [text('见 '), link('https://example.com/a'), text('，然后 '), link('https://example.com/b'), text('、再见！')])
  assert.deepEqual(content('是 https://example.com/c？'), [text('是 '), link('https://example.com/c'), text('？')])
})

test('a bare web address in full-width brackets or corner quotes links without the closing mark', () => {
  assert.deepEqual(content('资料（https://example.com/paper）很好'), [text('资料（'), link('https://example.com/paper'), text('）很好')])
  assert.deepEqual(content('「https://example.com/a」と『https://example.com/b』'), [text('「'), link('https://example.com/a'), text('」と『'), link('https://example.com/b'), text('』')])
  assert.deepEqual(content('【https://example.com/c】'), [text('【'), link('https://example.com/c'), text('】')])
})

test('a bare web address whose path holds Chinese or Japanese words keeps them and ends at the mark after them', () => {
  assert.deepEqual(content('见https://zh.wikipedia.org/wiki/北京。下一句'), [text('见'), link('https://zh.wikipedia.org/wiki/北京'), text('。下一句')])
  assert.deepEqual(content('https://ja.wikipedia.org/wiki/東京都、大阪'), [link('https://ja.wikipedia.org/wiki/東京都'), text('、大阪')])
})
