import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseInline} from './markdown-inline.ts'
import {toMarkdown} from './markdown-out.ts'
import {fromMarkdown} from './markdown-in.ts'
import type {Block, Inline, Note} from './model.ts'

const text = (value: string): Inline => ({type: 'text', value})
const code = (value: string): Inline => ({type: 'code', value})
const parse = (s: string) => parseInline(s, () => undefined)
const note = (blocks: Block[]): Note => ({id: 'n', title: 'Shell tips', notebook: 'nb', tags: [], blocks, links: [], updatedAt: '2026-12-01', rev: 'r', conflicts: [], gen: 0})
const read = (md: string) => {
  let n = 0
  return fromMarkdown(md, {fallback: '', id: () => `b${++n}`, resolve: () => undefined}).blocks.map(({id, ...b}) => b)
}

// A backtick with no partner only fails from where it stands: a code span closed before it is still a code span.
test('a stray backtick later in the line keeps the code spans before it', () => {
  assert.deepEqual(parse('Run `npm test` then press the ` key'), [text('Run '), code('npm test'), text(' then press the ` key')])
  assert.deepEqual(parse('`a` and `b` but ` alone'), [code('a'), text(' and '), code('b'), text(' but ` alone')])
  assert.deepEqual(parse('``x`` then `` stray'), [code('x'), text(' then `` stray')])
})

test('code before a link to a title holding a backtick survives export and import', () => {
  const link: Inline = {type: 'wikilink', target: 'The ` key', children: [text('The ` key')]}
  const blocks: Block[] = [{id: 'p', type: 'paragraph', content: [code('ls -la'), text(' see '), link]}]
  const md = toMarkdown(note(blocks), {title: () => undefined})
  assert.deepEqual(read(md), [{type: 'paragraph', content: [code('ls -la'), text(' see '), link]}], md)
})
