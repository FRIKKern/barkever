import {UNTITLED, wikilinks, type Library, type Note} from './model.ts'

export type Shelved = Library & {trash: Note[]}

type Split = Pick<Shelved, 'notes' | 'trash'>

export function split(all: Note[]): Split {
  const out: Split = {notes: [], trash: []}
  for (const n of all) (n.trashed ? out.trash : out.notes).push(n)
  return out
}

export function withFresh(lib: Split, fresh: Note[], ids: string[]): Split {
  const byId = new Map(fresh.map((n) => [n.id, n]))
  const changed = new Set([...ids, ...byId.keys()])
  const others = (xs: Note[]) => xs.filter((n) => !changed.has(n.id))
  const {notes, trash} = split([...byId.values()])
  return {notes: [...notes, ...others(lib.notes)], trash: [...trash, ...others(lib.trash)]}
}

const when = (n: Note) => {
  const at = Date.parse(n.trashed ?? '')
  return Number.isNaN(at) ? -Infinity : at
}

export const newestTrashed = (trash: Note[]) => [...trash].sort((a, b) => when(b) - when(a) || a.id.localeCompare(b.id))

export const linkedFrom = (notes: Note[], ids: string[]) => notes.filter((n) => !ids.includes(n.id) && [...n.links, ...wikilinks(n.blocks)].some((to) => ids.includes(to))).length

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const linkedLine = (linked: number, where: string) => (linked ? ` ${plural(linked, 'note links', 'notes link')} ${where}; their links will show as gone.` : '')

export function foreverAsk(note: Note, linked: number): string {
  return `Delete “${note.title || UNTITLED}” forever?${linkedLine(linked, 'here')} This can’t be undone.`
}

export const emptyAsk = (count: number, linked: number) => `Delete ${plural(count, 'note', 'notes')} in Trash forever?${linkedLine(linked, 'into Trash')} This can’t be undone.`

export function nextInPlace(before: string[], gone: string, left: string[]): string | undefined {
  const here = new Set(left)
  const at = before.indexOf(gone)
  return [...before.slice(at + 1), ...before.slice(0, Math.max(at, 0)).reverse()].find((id) => here.has(id))
}

const named = (note: Note) => `“${note.title || UNTITLED}”`

export const restoredLine = (note: Note) => `Restored ${named(note)}.`

export const deletedLine = (note: Note) => `Deleted ${named(note)} forever.`

export const notRestoredLine = (note: Note) => `Couldn’t restore ${named(note)} on this device.`

export const notDeletedLine = (note: Note) => `Couldn’t delete ${named(note)} on this device.`

// A write that failed may still have landed (it can fail after it was stored), so a failure line only says
// “Couldn’t” once the note is read back and found still in Trash; when it cannot be read back it says it cannot tell.
export const unsureRestoredLine = (note: Note) => `Couldn’t tell whether ${named(note)} was restored.`

export const unsureDeletedLine = (note: Note) => `Couldn’t tell whether ${named(note)} was deleted.`

export const outLine = (note: Note) => `${named(note)} is no longer in Trash.`

export const emptiedLine = (gone: number, failed: number, unsure = 0) =>
  unsure
    ? `Couldn’t tell whether ${plural(failed + unsure, 'note was', 'notes were')} deleted.`
    : failed
      ? `Couldn’t delete ${plural(failed, 'note', 'notes')} on this device.`
      : `Deleted ${plural(gone, 'note', 'notes')} forever.`

export const emptyTrashLine = 'Trash is empty. Notes you delete wait here until you restore them or delete them forever.'
