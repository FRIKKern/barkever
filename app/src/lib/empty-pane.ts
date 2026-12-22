import type {Shelf} from './notebooks.ts'
import type {Reach} from './online.ts'
import type {Search} from './scope.ts'
import {terms} from './search.ts'

export type EmptyPane = {line: string; make: boolean}

// keys: single-key shortcuts are on, so N makes a note. Off, the line does not offer it.
type Here = {s: Search; shelf: Shelf; shown: number; trash: number; canNew: boolean; settled: boolean; reach: Reach; keys?: boolean}

const say = (line: string, make = false): EmptyPane => ({line, make})

// Before this device has caught up with Barkpark once, an empty list proves nothing.
const ARRIVING: Record<Reach, string> = {
  online: 'Notes from Barkpark are still arriving.',
  offline: 'Notes from Barkpark will arrive when this device is online.',
  unreachable: 'Notes from Barkpark will arrive once Barkpark answers.',
  refused: 'This account doesn’t have access to the notes in Barkpark, so none can arrive.',
}

export function emptyPane({s, shelf, shown, trash, canNew, settled, reach, keys = true}: Here): EmptyPane {
  if (s.n) return say('That note isn’t on this device. It may have been deleted for good, or not arrived yet.')
  if (s.view === 'trash') return say(trash ? 'Pick a note to restore it or delete it forever.' : settled ? 'Nothing to restore.' : ARRIVING[reach])
  if (shown) return say(canNew && keys ? 'Pick a note, or press N for a new one.' : 'Pick a note.')
  if (!settled) return say(ARRIVING[reach], canNew && !terms(s.q).length && !(s.nb && !shelf.byId.has(s.nb)))
  if (terms(s.q).length) return say('No note to open. Try other words, or clear the search.')
  if (s.nb && !shelf.byId.has(s.nb)) return say('That notebook isn’t on this device.')
  if (!canNew) return say('No notebooks yet, so there is nowhere to put a new note.')
  if (s.nb) return say(`Nothing in ${shelf.byId.get(s.nb)!.name} yet.`, true)
  if (s.tag) return say(`No notes tagged #${s.tag} yet.`, true)
  return say('No notes yet.', true)
}
