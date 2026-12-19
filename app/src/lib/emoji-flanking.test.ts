import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseInline} from './markdown-inline.ts'

// Markdown from other apps often puts an emoji right against an _underscore_ mark. An emoji is a symbol, so the mark
// opens or closes beside it as it does beside ✅ or a full stop, whether the emoji is one UTF-16 unit or a surrogate pair.
const read = (s: string) => parseInline(s, () => undefined)

test('an underscore mark right after an emoji outside the BMP opens', () => {
  for (const emoji of ['🚀', '🎉', '✅']) {
    assert.deepEqual(read(`${emoji}_launch_`), [{type: 'text', value: emoji}, {type: 'em', children: [{type: 'text', value: 'launch'}]}], emoji)
    assert.deepEqual(read(`${emoji}__launch__`), [{type: 'text', value: emoji}, {type: 'strong', children: [{type: 'text', value: 'launch'}]}], emoji)
  }
})

test('an underscore mark right before an emoji outside the BMP closes', () => {
  for (const emoji of ['🚀', '🎉', '✅']) {
    assert.deepEqual(read(`_shipped_${emoji}`), [{type: 'em', children: [{type: 'text', value: 'shipped'}]}, {type: 'text', value: emoji}], emoji)
  }
})

test('an emoji inside the mark still lets it close and open as before', () => {
  assert.deepEqual(read('_🚀_'), [{type: 'em', children: [{type: 'text', value: '🚀'}]}])
  assert.deepEqual(read('snake_case_name'), [{type: 'text', value: 'snake_case_name'}])
})
