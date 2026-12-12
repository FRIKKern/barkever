import type {Shelf} from './notebooks.ts'
import type {Search} from './scope.ts'
import {terms} from './search.ts'

export type EmptyPane = {line: string; make: boolean}

type Here = {s: Search; shelf: Shelf; shown: number; trash: number; canNew: boolean}

const say = (line: string, make = false): EmptyPane => ({line, make})

export function emptyPane({s, shelf, shown, trash, canNew}: Here): EmptyPane {
  if (s.n) return say('That note isn’t on this device. It may have been deleted for good, or not arrived yet.')
  if (s.view === 'trash') return say(trash ? 'Pick a note to restore it or delete it forever.' : 'Nothing to restore.')
  if (shown) return say(canNew ? 'Pick a note, or press N for a new one.' : 'Pick a note.')
  if (terms(s.q).length) return say('No note to open. Try other words, or clear the search.')
  if (s.nb && !shelf.byId.has(s.nb)) return say('That notebook isn’t on this device.')
  if (!canNew) return say('No notebooks yet, so there is nowhere to put a new note.')
  if (s.nb) return say(`Nothing in ${shelf.byId.get(s.nb)!.name} yet.`, true)
  if (s.tag) return say(`No notes tagged #${s.tag} yet.`, true)
  return say('No notes yet.', true)
}
