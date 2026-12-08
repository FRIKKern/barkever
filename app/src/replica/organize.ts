import type {NoteDoc, Ref} from './note.ts'
import {ticked} from '../lib/board.ts'

type Change = [shown: Partial<NoteDoc>, after: Partial<NoteDoc>]

const ref = (id: string): Ref => ({_type: 'reference', _ref: id})

export function move(n: NoteDoc, from: string | null, to: string): Change {
  const shown = n.notebook?._ref === from ? n.notebook : from ? ref(from) : undefined
  return [{notebook: shown}, {notebook: from === to ? shown : ref(to)}]
}

export const tagsTo = (shown: string[], tags: string[]): Change => [{tags: shown}, {tags}]

export const tickAt = (n: NoteDoc, box: string): NoteDoc => ({...n, body: n.body && {...n.body, blocks: ticked(n.body.blocks, box)}})

const sameTag = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase()

export function withTag(tags: string[], known: string[], typed: string): string[] {
  const t = typed.trim().replace(/^#+/, '').trim().replace(/\s+/g, '-')
  if (!t || tags.some(sameTag(t))) return tags
  return [...tags, known.find(sameTag(t)) ?? t.toLowerCase()]
}
