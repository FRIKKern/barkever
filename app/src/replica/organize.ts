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

export const tagName = (typed: string) => typed.trim().replace(/^#+/, '').trim().replace(/\s+/g, '-')

export function withTag(tags: string[], known: string[], typed: string): string[] {
  const t = tagName(typed)
  if (!t || tags.some(sameTag(t))) return tags
  return [...tags, known.find(sameTag(t)) ?? t.toLowerCase()]
}

export type TagStep = {add: string} | {remove: string}

// What one press does to the tags as they stand now, and the tag it names: the spelling already on the note for an add
// that is already there, so the line can say which tag it found.
export function stepTags(tags: string[], known: string[], step: TagStep): {tags: string[]; tag: string} {
  if ('remove' in step) return {tags: tags.includes(step.remove) ? tags.filter((t) => t !== step.remove) : tags, tag: step.remove}
  const next = withTag(tags, known, step.add)
  const t = tagName(step.add)
  return {tags: next, tag: next === tags ? (tags.find(sameTag(t)) ?? t) : next[next.length - 1]}
}
