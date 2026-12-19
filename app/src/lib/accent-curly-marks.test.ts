import {test} from 'node:test'
import assert from 'node:assert/strict'
import {find} from './search.ts'
import {hitLine, type Block, type Note} from './model.ts'

const said = (value: string): Block[] => [{id: 'p', type: 'paragraph', content: [{type: 'text', value}]}]
const note = (id: string, title: string, blocks: Block[]): Note => ({id, title, notebook: null, tags: [], blocks, links: [], updatedAt: '2026-10-01', rev: '', conflicts: [], gen: 0})
const marked = (text: string, marks: string[]) => marks.some((m) => text.toLowerCase().includes(m))

test('a word with an accent and an apostrophe is marked where it is stored decomposed and typeset with a curly apostrophe', () => {
  const menu = note('menu', 'Lunch', [...said('Soup of the day'), ...said('Order from Café’s menu')].map((b, i) => ({...b, id: `p${i}`})))
  const {notes, marks} = find([menu], "café's")
  assert.deepEqual(notes, [menu])
  assert.ok(marked('Café’s', marks), marks.join())
  assert.equal(hitLine(menu, marks, () => undefined), 'Order from Café’s menu')
})

test('a title stored decomposed with a curly apostrophe is marked for a query typed composed and straight, and the other way round', () => {
  const decomposed = note('decomposed', 'Amélie’s garden', [])
  const composed = note('composed', "Amélie's garden", [])
  const notes = [decomposed, composed]
  const typed = find(notes, "amélie's")
  assert.equal(typed.notes.length, 2)
  for (const n of notes) assert.ok(marked(n.title, typed.marks), `${n.id}: ${typed.marks.join()}`)
  const curly = find(notes, 'amélie’s')
  assert.equal(curly.notes.length, 2)
  for (const n of notes) assert.ok(marked(n.title, curly.marks), `${n.id}: ${curly.marks.join()}`)
})
