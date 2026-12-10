import {same, sameContent} from './merge.ts'
import {malformedIn, NOTE_FIELDS, rawOf, withRaw, type NoteDoc} from './note.ts'
import type {Entry, LocalNote} from './db.ts'

const REWRITTEN_BY_ANY_WRITE = ['by', 'links', 'conflicts']

export const locks = (malformed: readonly string[], changed: readonly string[]) =>
  changed.length > 0 && malformed.some((field) => REWRITTEN_BY_ANY_WRITE.includes(field) || changed.includes(field))

export const lockedIn = (note: {unreadable?: readonly string[]; held?: true}, field: string) => !!note.held || locks(note.unreadable ?? [], [field])

export const queuedFields = (e: Entry, base: NoteDoc, note: NoteDoc) => NOTE_FIELDS.filter((f) => [base, ...(e.sent ?? [])].some((x) => !same(note[f], x[f])))

export const holds = (note: NoteDoc, e: Entry | null | undefined) =>
  !!e && !e.delete && locks([...malformedIn(note), ...malformedIn(e.base)], e.base ? queuedFields(e, e.base, note) : [...NOTE_FIELDS])

export function readAgain(note: LocalNote, before: NoteDoc | null, doc: NoteDoc): LocalNote {
  const now = new Set(malformedIn(doc))
  const read: LocalNote = {...note}
  for (const f of malformedIn(note) as (keyof NoteDoc)[]) if (!now.has(f) && same(note[f], before?.[f])) Object.assign(read, {[f]: doc[f]})
  return {...withRaw(read, rawOf(doc)), _gen: (note._gen ?? 0) + (sameContent(note, read) ? 0 : 1)}
}
