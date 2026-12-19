import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaultStringifySearch} from '@tanstack/react-router'
import {parseSearch, scopeName, visibleNotes} from './scope.ts'
import {shelve} from './notebooks.ts'
import type {Note} from './model.ts'
import {parseUrlSearch} from './url-search.ts'

const fromUrl = (raw: string) => parseSearch(parseUrlSearch(raw))
const note = (id: string, tags: string[]): Note => ({id, title: id, notebook: 'nb', tags, blocks: [], links: [], updatedAt: '', rev: '', conflicts: [], gen: 0})

test('a typed ?tag= keeps its exact text even when it looks like a number or a boolean', () => {
  for (const tag of ['2024', '0', '1e3', '007', '1.0', 'true', 'false', 'null', '-1']) assert.equal(fromUrl(`?tag=${tag}`).tag, tag, tag)
  for (const q of ['2024', '1e3', 'true']) assert.equal(fromUrl(`?q=${q}`).q, q, q)
})

test('a numeric ?tag= filters to that tag instead of falling back to All notes', () => {
  const notes = [note('year', ['2024']), note('other', ['work'])]
  const s = fromUrl('?tag=2024')
  assert.equal(scopeName(s, shelve([])), '#2024')
  assert.deepEqual(visibleNotes(notes, s, shelve([])).notes.map((n) => n.id), ['year'])
})

test('tags the app writes itself still round-trip, and other keys parse as before', () => {
  for (const tag of ['2024', 'true', 'work']) assert.equal(fromUrl(defaultStringifySearch({tag})).tag, tag)
  assert.deepEqual(fromUrl('?view=trash&nb=x&tag=ideas'), {nb: 'x', tag: 'ideas', q: undefined, n: undefined, view: 'trash', line: undefined})
  assert.equal(fromUrl('?tag=').tag, undefined)
})
