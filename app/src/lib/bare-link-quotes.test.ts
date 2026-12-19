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

// A quoted web address in imported text links the address, not the quote mark that closes it.
test('a bare web address in quotes becomes a link without the closing quote', () => {
  assert.deepEqual(content('Read "https://example.com/guide" first.'), [text('Read "'), link('https://example.com/guide'), text('" first.')])
  assert.deepEqual(content("the 'https://example.com' page"), [text("the '"), link('https://example.com'), text("' page")])
  assert.deepEqual(content('see “https://example.com/a”.'), [text('see “'), link('https://example.com/a'), text('”.')])
})

test('a quote mark inside a bare web address stays in the link', () => {
  assert.deepEqual(content("go to https://example.com/it's/here now"), [text('go to '), link("https://example.com/it's/here"), text(' now')])
})

// Norwegian and French close a quote with », German with “ or ‘, and an address can end a sentence that trails off.
test('a bare web address in guillemets, German quotes or before an ellipsis links without the closing mark', () => {
  assert.deepEqual(content('Les «https://example.com/guide» først.'), [text('Les «'), link('https://example.com/guide'), text('» først.')])
  assert.deepEqual(content('le ‹https://example.com/a› ici'), [text('le ‹'), link('https://example.com/a'), text('› ici')])
  assert.deepEqual(content('Siehe „https://example.com/a“ und ‚https://example.com/b‘.'), [text('Siehe „'), link('https://example.com/a'), text('“ und ‚'), link('https://example.com/b'), text('‘.')])
  assert.deepEqual(content('More at https://example.com/docs…'), [text('More at '), link('https://example.com/docs'), text('…')])
})
