import {same} from './merge.ts'
import {malformedIn, NOTE_FIELDS, type NoteDoc} from './note.ts'

const REWRITTEN_BY_ANY_WRITE = ['by', 'links', 'conflicts']

export const locks = (malformed: readonly string[], changed: readonly string[]) =>
  changed.length > 0 && malformed.some((field) => REWRITTEN_BY_ANY_WRITE.includes(field) || changed.includes(field))

export const lockedIn = (note: {unreadable?: readonly string[]}, field: string) => locks(note.unreadable ?? [], [field])

export const lockedEdit = (before: NoteDoc, after: NoteDoc) => locks(malformedIn(before), NOTE_FIELDS.filter((field) => !same(before[field], after[field])))
