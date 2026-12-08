import {db} from './db.ts'
import {deleteBlankDraft} from './local.ts'
import {empty} from './made.ts'

export const dropIfBlank = deleteBlankDraft

export async function dropBlankDrafts(open?: string) {
  for (const doc of await (await db()).getAll('notes')) if (doc._id !== open && !doc.trashed && empty(doc)) await dropIfBlank(doc._id)
}
