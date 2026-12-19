import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fromMarkdown, type Read} from './markdown-in.ts'
import {parseInline, unsafeHref} from './markdown-inline.ts'

const read = (): Read => {
  let n = 0
  return {fallback: 'F', id: () => `b${++n}`, resolve: () => undefined}
}

// A browser drops tabs and line breaks anywhere in an address and control characters before it, so each of these opens as script.
const HIDDEN = ['java\tscript:alert(1)', 'jav\rascript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', '\u0000 javascript:alert(1)', 'v\tbscript:msgbox(1)', 'da\tta:text/html,hi']

const opensAs = (href: string) => new URL(href, 'https://example.com/').protocol

const addresses = (x: unknown): string[] =>
  Array.isArray(x)
    ? x.flatMap(addresses)
    : x && typeof x === 'object'
      ? Object.entries(x).flatMap(([k, v]) => ((k === 'href' || k === 'src') && typeof v === 'string' ? [v] : addresses(v)))
      : []

test('a script address split by a tab or line break, or led by a control character, is unsafe as the browser reads it', () => {
  for (const href of HIDDEN) {
    assert.match(opensAs(href), /^(javascript|vbscript|data):$/, JSON.stringify(href))
    assert.equal(unsafeHref(href), true, JSON.stringify(href))
  }
  for (const href of ['https://example.com/java\tscript:x', 'notes/javascript:x', '#javascript:x']) assert.equal(unsafeHref(href), false, JSON.stringify(href))
})

test('an imported link or image whose address hides a script scheme comes in as words, not as a link', () => {
  for (const href of HIDDEN) {
    const inline = parseInline(`[x](<${href}>)`, () => undefined)
    assert.deepEqual(addresses(inline), [], JSON.stringify(href))
    const {blocks} = fromMarkdown(`[x](<${href}>) and <${href}>\n\n![pic](${href})`, read())
    for (const at of addresses(blocks)) assert.doesNotMatch(opensAs(at), /^(javascript|vbscript|data):$/, JSON.stringify(at))
  }
})
