import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DELETED, linkCandidates, linkPreview, linkTitle, PICKS} from './link-pick.ts'
import type {Note} from './model.ts'

const note = (id: string, title: string, updatedAt: string, notebook: string | null = 'nb-work'): Note => ({id, title, notebook, tags: [], blocks: [], links: [], updatedAt, rev: '', conflicts: [], gen: 0})

const notes = [
  note('kick', 'Harbor redesign: kickoff', '2026-10-02'),
  note('call', 'Client call: Harbor', '2026-10-03', 'nb-home'),
  note('map', 'Harbor redesign: sitemap', '2026-10-04'),
  note('blank', '  ', '2026-10-05'),
  note('bread', 'Recipes: sourdough', '2026-10-01', null),
]
const names: Record<string, string> = {'nb-work': 'Projects', 'nb-home': 'Home'}
const pick = (q: string, from = 'map') => linkCandidates(notes, from, q, (id) => (id ? names[id] : ''))
const titles = (q: string, from?: string) => pick(q, from).map((c) => c.title)

test('a title that starts with the query comes first, then any title holding it, newest first', () => {
  assert.deepEqual(titles('harbor'), ['Harbor redesign: kickoff', 'Client call: Harbor'])
  assert.deepEqual(titles('HARB'), ['Harbor redesign: kickoff', 'Client call: Harbor'])
})

test('every word must be in the title, in any order', () => {
  assert.deepEqual(titles('red harb'), ['Harbor redesign: kickoff'])
  assert.deepEqual(titles('harbor sourdough'), [])
})

test('an empty query offers the newest notes; the open note and untitled notes are never offered', () => {
  assert.deepEqual(titles(''), ['Client call: Harbor', 'Harbor redesign: kickoff', 'Recipes: sourdough'])
  assert.deepEqual(titles('  ', 'kick'), ['Harbor redesign: sitemap', 'Client call: Harbor', 'Recipes: sourdough'])
})

test('a candidate carries the exact id and its notebook as the badge', () => {
  assert.deepEqual(pick('client'), [{title: 'Client call: Harbor', id: 'call', type: 'Home'}])
  assert.deepEqual(pick('sour'), [{title: 'Recipes: sourdough', id: 'bread', type: ''}])
})

test(`at most ${PICKS} candidates`, () => {
  const many = Array.from({length: 30}, (_, i) => note(`n${i}`, `Note ${i}`, `2026-10-${String(i + 1).padStart(2, '0')}`))
  const got = linkCandidates(many, 'x', 'note', () => '')
  assert.equal(got.length, PICKS)
  assert.equal(got[0].id, 'n29')
})

test('a link preview names the note, its first line and its notebook; a deleted note says so', () => {
  const byId = new Map(notes.map((n) => [n.id, n]))
  const named = (id: string | null) => (id ? names[id] : '')
  const withText = {...notes[0], blocks: [{id: 'b', type: 'paragraph', content: [{type: 'text', value: 'Goals for the site.'}]}]}
  assert.deepEqual(linkPreview(new Map([['kick', withText]]), 'kick', named), {title: 'Harbor redesign: kickoff', excerpt: 'Goals for the site.', subtitle: 'Projects'})
  assert.deepEqual(linkPreview(new Map([['e', note('e', '', '2026-10-06', null)]]), 'e', named), {title: 'Untitled', excerpt: 'No text yet', subtitle: ''})
  assert.deepEqual(linkPreview(byId, 'gone', named), {title: 'Deleted note', excerpt: 'This note was deleted, so the link goes nowhere.', subtitle: '', missing: true})
})

test('a title typed whole ranks first, ahead of newer titles that start with it', () => {
  const many = Array.from({length: 12}, (_, i) => note(`k${i}`, `Kickoff ${i}`, `2026-10-${String(i + 10).padStart(2, '0')}`))
  const got = linkCandidates([note('exact', 'Kickoff', '2026-09-01'), ...many], 'x', 'kickoff', () => '')
  assert.equal(got[0].id, 'exact')
  assert.equal(got.length, PICKS)
  for (const title of ['Tide  gauge', '#1 plan']) {
    const newer = Array.from({length: 12}, (_, i) => note(`n${i}`, `${title} ${i}`, `2026-10-${String(i + 10).padStart(2, '0')}`))
    assert.equal(linkCandidates([note('exact', title, '2026-09-01'), ...newer], 'x', title, () => '')[0].id, 'exact', title)
  }
})

test('a link resolves to the note title, Untitled when blank, and missing when the note is gone', () => {
  const byId = new Map([...notes, note('e', '', '2026-10-06')].map((n) => [n.id, n]))
  assert.deepEqual(linkTitle(byId, 'kick'), {title: 'Harbor redesign: kickoff'})
  assert.deepEqual(linkTitle(byId, 'e'), {title: 'Untitled'})
  assert.deepEqual(linkTitle(byId, 'gone'), {missing: true})
})

test('canonically equivalent accented titles match and an exact title wins despite extra query spaces', () => {
  const matching = [note('exact', 'Cafe\u0301  plan', '2026-09-01'), note('more', 'Café plan notes', '2026-09-02')]
  const found = linkCandidates(matching, 'x', '  Café plan  ', () => '')
  assert.deepEqual(found.map((n) => n.id), ['exact', 'more'])
  assert.equal(found[0].title, matching[0].title)
})

test('a title that starts with what was typed, # and all, ranks as a prefix match', () => {
  const hashed = note('hash', '#1 priorities', '2026-09-01')
  const newer = Array.from({length: PICKS}, (_, i) => note(`p${i}`, `Top 1 priority ${i}`, `2026-10-${String(i + 10).padStart(2, '0')}`))
  const got = linkCandidates([hashed, ...newer], 'x', '#1 pri', () => '')
  assert.equal(got[0].id, 'hash')
  assert.equal(got.length, PICKS)
})

test('a straight apostrophe finds a title with a curly one, and the other way round', () => {
  const curly = [note('mum', 'Mum’s birthday', '2026-09-01'), note('other', 'Birthday list', '2026-10-01')]
  assert.deepEqual(linkCandidates(curly, 'x', "mum's", () => '').map((c) => c.id), ['mum'])
  assert.deepEqual(linkCandidates(curly, 'x', "Mum's birthday", () => '').map((c) => c.id), ['mum'])
  assert.equal(linkCandidates(curly, 'x', "Mum's birthday", () => '')[0].title, 'Mum’s birthday')
  const plain = [note('dad', "Dad's tools", '2026-09-01'), ...Array.from({length: PICKS}, (_, i) => note(`d${i}`, `Dad’s tools ${i}`, `2026-10-${String(i + 10).padStart(2, '0')}`))]
  assert.equal(linkCandidates(plain, 'x', 'dad’s tools', () => '')[0].id, 'dad')
})
