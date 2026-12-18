import {test} from 'node:test'
import assert from 'node:assert/strict'
import {toMarkdown} from './markdown-out.ts'
import {fromMarkdown} from './markdown-in.ts'
import type {Block, Note} from './model.ts'

const read = (md: string) => {
  let k = 0
  return fromMarkdown(md, {fallback: '', id: () => `b${++k}`, resolve: () => undefined}).blocks
}

const note = (blocks: Block[]): Note => ({id: 'n', title: 'Build', notebook: null, tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})

const MAKE = 'all:\n\tgo build ./...\n\t\techo done\n  \tmixed'
const GO = 'func main() {\n\tfmt.Println("hi")\n}'

// A Makefile recipe must start with a tab and Go is written with tabs, so a code block keeps the tabs it was written
// with: export writes them as they are, and import reads them back as tabs, not as four spaces each.
test('a code block keeps the tabs that lead its lines through export and import', () => {
  const [code] = read(toMarkdown(note([{id: 'c', type: 'code', lang: 'make', value: MAKE}]), {title: () => undefined}))
  assert.equal(code.type, 'code')
  assert.equal(code.value, MAKE)
})

test('a code block inside a list item keeps its tabs too', () => {
  const blocks: Block[] = [{id: 'l', type: 'list', items: [{content: [{type: 'text', value: 'step'}], children: [{id: 'c', type: 'code', value: GO}]}]}]
  const [list] = read(toMarkdown(note(blocks), {title: () => undefined}))
  const [code] = (list.items![0] as {children: Block[]}).children
  assert.equal(code.value, GO)
})

test('a fence drops only the columns its indent takes, so a tab cut through by it leaves the spaces past it', () => {
  assert.equal(read('  ```\n\tx\n  \ty\n   ```').at(0)!.value, '  x\n\ty')
  const [list] = read('- a\n\n  ```\n  \tx\n\t\ty\n  ```')
  assert.equal((list.items![0] as {children: Block[]}).children[0].value, '\tx\n  \ty')
})

test('tabs still lead list items and their lines into place', () => {
  const [list] = read('1) first\n\tthe rest\n2) second\n\t- inner')
  assert.equal(list.items!.length, 2)
  assert.equal((list.items![1] as {children: Block[]}).children[0].type, 'list')
})
