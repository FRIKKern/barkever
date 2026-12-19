import assert from 'node:assert/strict'
import {test} from 'node:test'
import {linkPreview} from './link-pick.ts'
import {snippet, type Block, type Note} from './model.ts'

const words = (value: string) => [{type: 'text', value}]
const note = (blocks: Block[]): Note => ({id: 'n', title: 'Deploy', notebook: null, tags: [], blocks, links: [], updatedAt: '2026-12-01T09:00:00Z', rev: '', conflicts: [], gen: 0})
const none = () => undefined

test('a note whose words sit only in a heading, quote or code block shows them, not No text yet', () => {
  assert.equal(snippet(note([{id: 'h', type: 'heading', level: 2, content: words('Agenda')}]), none), 'Agenda')
  assert.equal(snippet(note([{id: 'q', type: 'blockquote', content: words('Be kind to the harbour.')}]), none), 'Be kind to the harbour.')
  assert.equal(snippet(note([{id: 'c', type: 'code', lang: 'sh', value: '\n  pnpm install --frozen-lockfile\npnpm test\n'}]), none), 'pnpm install --frozen-lockfile')
  assert.equal(linkPreview(new Map([['n', note([{id: 'c', type: 'code', value: 'git push'}])]]), 'n', () => '').excerpt, 'git push')
})

test('a paragraph or list still reads before a heading, and a note with no words still says so', () => {
  const heading: Block = {id: 'h', type: 'heading', level: 1, content: words('Trip')}
  assert.equal(snippet(note([heading, {id: 'p', type: 'paragraph', content: words('Pack the rope.')}]), none), 'Pack the rope.')
  assert.equal(snippet(note([heading, {id: 'l', type: 'list', items: [{content: words('Buy rope')}]}]), none), 'Buy rope')
  assert.equal(snippet(note([{id: 'e', type: 'heading', level: 1, content: words('  ')}, {id: 'c', type: 'code', value: '\n \n'}]), none), 'No text yet')
})
