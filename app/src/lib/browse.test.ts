import {mapShape, sameShape} from './mini-map.ts'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {toNote, toNotebook, type BpNote, type BpNotebook} from './note-docs.ts'
import {indexLinks} from './links.ts'
import {GRAPH, layoutGraph, wrapLabel} from './graph-layout.ts'
import {layoutMap} from './mini-map.ts'
import {shelve} from './notebooks.ts'
import {today} from './today.ts'
import {landing, leaveNote, parseSearch, scopeName, visibleNotes, type Search} from './scope.ts'
import {isBlank, type Library, type Note} from './model.ts'

const docs = readFileSync(new URL('../../../fixtures/notes.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const lib: Library = {
  notes: docs.filter((d) => d._type === 'note').map((d) => toNote(d as BpNote)),
  notebooks: docs.filter((d) => d._type === 'notebook').map((d) => toNotebook(d as BpNotebook)),
}
const links = indexLinks(lib)
const note = (id: string, links: string[] = [], extra: Partial<Note> = {}): Note => ({id, title: id, notebook: 'nb', tags: [], blocks: [], links, updatedAt: '', rev: '', conflicts: [], gen: 0, ...extra})

test('backlinks come from links[] and body wikilinks, without self links or missing notes', () => {
  const l = indexLinks({notebooks: [], notes: [note('a', ['b', 'a', 'gone']), note('b'), note('c', [], {blocks: [{id: 'p', type: 'paragraph', content: [{type: 'wikilink', docId: 'b'}]}]})]})
  assert.deepEqual(l.outs('a'), ['b'])
  assert.deepEqual(l.backs('b'), ['a', 'c'])
  assert.equal(l.degree('b'), 2)
  assert.equal(l.total, 2)
})

test('the sitemap fixture: 3 in, 1 out, and a same-tag note that is not already linked', () => {
  assert.deepEqual(links.outs('fx-note-01'), ['fx-note-00'])
  assert.equal(links.backs('fx-note-01').length, 3)
  const shared = links.sharesTag('fx-note-01', 4)
  assert.ok(shared.length > 0)
  for (const id of shared) assert.ok(!links.outs('fx-note-01').includes(id) && !links.backs('fx-note-01').includes(id))
})

test('the graph puts backlinks left, links right, same tag above and below, all inside the frame', () => {
  const g = layoutGraph('fx-note-01', links)
  const at = new Map(g.nodes.map((n) => [n.key, n]))
  for (const id of links.backs('fx-note-01')) assert.ok(at.get(id)!.x < GRAPH.cx, id)
  for (const id of links.outs('fx-note-01')) assert.ok(at.get(id)!.x > GRAPH.cx, id)
  for (const n of g.nodes.filter((n) => n.kind === 'tagged')) assert.equal(n.x, GRAPH.cx)
  for (const n of g.nodes) assert.ok(n.x >= 0 && n.x <= GRAPH.W && n.y >= 0 && n.y <= GRAPH.H, n.key)
  assert.equal(new Set(g.nodes.map((n) => n.key)).size, g.nodes.length)
  assert.ok(g.edges.every((e) => at.has(e.a) && at.has(e.b)))
})

test('more than four backlinks fold into "+n more"', () => {
  const l = indexLinks({notebooks: [], notes: [note('hub'), ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => note(id, ['hub']))]})
  const g = layoutGraph('hub', l)
  assert.equal(g.nodes.filter((n) => n.kind === 'n').length, 3)
  assert.equal(g.nodes.find((n) => n.kind === 'more')?.label, '+3 more')
})

test('a lonely note says so', () => {
  assert.equal(layoutGraph('x', indexLinks({notebooks: [], notes: [note('x')]})).empty, true)
})

test('labels wrap to two lines and end in an ellipsis when cut', () => {
  assert.deepEqual(wrapLabel('Harbor redesign: wireframes', 16), ['Harbor redesign:', 'wireframes'])
  assert.deepEqual(wrapLabel('Article: Information architecture today', 16), ['Article:', 'Information…'])
})

test('the mini map gives every note in a notebook its own slot inside its box', () => {
  const map = layoutMap(lib, links)
  assert.equal(map.pos.size, lib.notes.length)
  assert.equal(new Set([...map.pos.values()].map((p) => `${p.x},${p.y}`)).size, lib.notes.length)
  for (const b of map.boxes) for (const id of b.notes) {
    const p = map.pos.get(id)!
    assert.ok(p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h, id)
  }
})

test('notebook scope includes its stack; colours are stable tokens', () => {
  const shelf = shelve(lib.notebooks)
  const work = visibleNotes(lib.notes, {nb: 'fx-nb-work'}, shelf).notes
  assert.ok(work.some((n) => n.notebook === 'fx-nb-projects') && work.some((n) => n.notebook === 'fx-nb-meetings'))
  assert.match(shelf.colour('fx-nb-projects'), /^var\(--nb-\d\)$/)
  assert.equal(shelf.colour(null), 'var(--c-faint)')
  assert.deepEqual(shelf.path('fx-nb-projects'), ['Work', 'Projects'])
  assert.ok(visibleNotes(lib.notes, {tag: 'harbor'}, shelf).notes.every((n) => n.tags.includes('harbor')))
  assert.ok(visibleNotes(lib.notes, {nb: 'fx-nb-home', q: 'harbor sitemap'}, shelf).notes.some((n) => n.id === 'fx-note-01'))
})

test('a notebook that is its own parent, or its parent\'s parent, still shows at the top', () => {
  assert.deepEqual(shelve([{id: 'a', name: 'A', parent: 'a'}]).roots.map((nb) => nb.id), ['a'])
  assert.deepEqual(shelve([{id: 'a', name: 'A', parent: 'a'}]).children('a'), [])
  const pair = shelve([{id: 'a', name: 'A', parent: 'b'}, {id: 'b', name: 'B', parent: 'a'}])
  assert.deepEqual(pair.roots.map((nb) => nb.id), ['a', 'b'])
  assert.deepEqual(pair.children('a'), [])
})

test('search params keep only non-empty strings, and view is tasks or nothing', () => {
  assert.deepEqual(parseSearch({nb: 'x', n: '', q: 3, tag: undefined}), {nb: 'x', tag: undefined, q: undefined, n: undefined, view: undefined, line: undefined})
  assert.deepEqual(parseSearch({view: 'tasks', line: 'b:2', n: 'a'}), {nb: undefined, tag: undefined, q: undefined, n: 'a', view: 'tasks', line: 'b:2'})
  assert.equal(parseSearch({view: 'board'}).view, undefined)
  assert.equal(parseSearch({line: ''}).line, undefined)
})

test('a line or the board left over from one note does not follow you to the next; one the link sets stays', () => {
  const go = (from: Search, to: (s: Search) => Search) => leaveNote({search: from, next: to})
  assert.deepEqual(go({nb: 'x', q: 'y', n: 'a', line: 'b:0'}, (s) => ({...s, n: 'c'})), {nb: 'x', q: 'y', n: 'c', line: undefined, view: undefined})
  assert.deepEqual(go({n: 'a', line: 'b:0'}, (s) => ({...s, n: undefined})), {n: undefined, line: undefined, view: undefined})
  assert.deepEqual(go({view: 'tasks'}, (s) => ({...s, q: undefined, n: 'c'})), {view: undefined, q: undefined, n: 'c', line: undefined})
  assert.deepEqual(go({view: 'tasks'}, () => ({n: 'a', line: 'b:2'})), {n: 'a', line: 'b:2', view: undefined})
  assert.deepEqual(go({n: 'a', line: 'b:0'}, () => ({view: 'tasks'})), {view: 'tasks', line: undefined})
  assert.deepEqual(go({n: 'a', line: 'b:0'}, (s) => ({...s, q: 'z'})), {n: 'a', line: 'b:0', q: 'z'})
  assert.deepEqual(go({n: 'a', line: 'b:0'}, () => ({n: 'a', line: 'c:1'})), {n: 'a', line: 'c:1'})
  assert.equal(scopeName({view: 'tasks', nb: 'fx-nb-home'}, shelve(lib.notebooks)), 'Tasks')
})

test('a new note lands where you are and stays in the list it was made from', () => {
  const shelf = shelve(lib.notebooks)
  assert.deepEqual(landing({nb: 'fx-nb-projects', q: 'x'}, shelf), {notebook: 'fx-nb-projects', tags: [], search: {nb: 'fx-nb-projects', tag: undefined}})
  assert.deepEqual(landing({tag: 'harbor'}, shelf), {notebook: 'fx-nb-inbox', tags: ['harbor'], search: {nb: undefined, tag: 'harbor'}})
  assert.deepEqual(landing({nb: 'fx-nb-gone'}, shelf), {notebook: 'fx-nb-inbox', tags: [], search: {nb: 'fx-nb-inbox', tag: undefined}})
  assert.equal(landing({}, shelve([])), null)
  for (const s of [{tag: 'harbor'}, {nb: 'fx-nb-gone'}, {nb: 'fx-nb-work'}]) {
    const l = landing(s, shelf)!
    const made = note('new', [], {notebook: l.notebook, tags: l.tags})
    assert.ok(visibleNotes([made], l.search, shelf).notes.length === 1, JSON.stringify(s))
  }
})

test('a note is blank only with no title and no text, image or other content in the body', () => {
  const p = (text: string) => ({id: 'p', type: 'paragraph', content: text ? [{type: 'text', value: text}] : []})
  assert.equal(isBlank(note('x', [], {title: '', blocks: [p('')]})), true)
  assert.equal(isBlank(note('x', [], {title: ' ', blocks: [p(' '), {id: 'l', type: 'list', items: [[]]}]})), true)
  assert.equal(isBlank(note('x', [], {title: 'Hi', blocks: [p('')]})), false)
  assert.equal(isBlank(note('x', [], {title: '', blocks: [p('words')]})), false)
  assert.equal(isBlank(note('x', [], {title: '', blocks: [{id: 'i', type: 'image'}]})), false)
})

test('the mini map keeps its layout through title, body and order changes, and redoes it for a move or a new link', () => {
  const lib = {notebooks: [], notes: [{id: 'a', notebook: 'n1', title: 'A', blocks: []}, {id: 'b', notebook: 'n1', title: 'B', blocks: []}]} as never
  const links = (b: string[] = []) => ({outs: (id: string) => (id === 'b' ? b : [])}) as never
  const shape = mapShape(lib, links())
  const [a, b] = (lib as {notes: object[]}).notes
  const retitled = {notebooks: [], notes: [b, {...a, title: 'New', blocks: [{id: 'p'}]}]} as never
  assert.ok(sameShape(shape, mapShape(retitled, links())))
  assert.ok(!sameShape(shape, mapShape({notebooks: [], notes: [a, {...b, notebook: 'n2'}]} as never, links())))
  assert.ok(!sameShape(shape, mapShape(lib, links(['a']))))
  assert.ok(!sameShape(shape, mapShape({notebooks: [], notes: [a]} as never, links())))
})

test('a notebook three deep shows, counts, and moves inside its top stack', () => {
  const shelf = shelve([
    {id: 'a', name: 'A', parent: null},
    {id: 'b', name: 'B', parent: 'a'},
    {id: 'c', name: 'C', parent: 'b'},
    {id: 'd', name: 'D', parent: 'c'},
  ])
  const listed = shelf.roots.flatMap((nb) => [nb.id, ...shelf.children(nb.id).map((c) => c.id)])
  assert.deepEqual(listed, ['a', 'b', 'c', 'd'])
  assert.deepEqual(shelf.scope('a'), ['a', 'b', 'c', 'd'])
  assert.deepEqual(shelf.path('d'), ['A', 'D'])
  const deep = note('deep', [], {notebook: 'd'})
  assert.deepEqual(visibleNotes([deep], {nb: 'a'}, shelf).notes, [deep])
})

test('a new note finds an Inbox whose stored name has spaces around it, as Today and a restored note do', () => {
  for (const [archive, inbox] of [['Archive', 'Inbox '], ['  Archive', ' INBOX']]) {
    const shelf = shelve([
      {id: 'nb-archive', name: archive, parent: null},
      {id: 'nb-inbox', name: inbox, parent: null},
    ])
    assert.equal(shelf.roots[0].id, 'nb-archive')
    assert.equal(today(new Date('2026-12-01T12:00:00Z'), shelf)?.notebook, 'nb-inbox')
    for (const s of [{}, {tag: 'harbor'}, {nb: 'nb-gone'}]) assert.equal(landing(s, shelf)?.notebook, 'nb-inbox', JSON.stringify([inbox, s]))
  }
})
