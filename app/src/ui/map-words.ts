import {ZOOMS} from '../lib/map-layout'
import {UNTITLED} from '../lib/model'
import type {World} from './world'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// What a screen reader hears when a map dot gets focus: the same facts the card shows, said once, in the name.
export function nodeName(w: World, id: string): string {
  const note = w.links.byId.get(id)
  const path = note ? w.shelf.path(note.notebook) : []
  const where = path.length ? `in ${path.join(' › ')}` : 'no notebook'
  return `${w.links.title(id) || UNTITLED}, ${where}, linked from ${count(w.links.backs(id).length, 'note', 'notes')}, links to ${count(w.links.outs(id).length, 'note', 'notes')}`
}

// One line per zoom press, so the size you see is the size you hear, and a press at the end says why nothing moved.
export function zoomWords(step: number, fit = false): string {
  const pct = `Zoom ${Math.round(ZOOMS[step] * 100)}%`
  if (fit) return `${pct}, fitted to the notes`
  if (step === ZOOMS.length - 1) return `${pct}, as close as it goes`
  if (step === 0) return `${pct}, as far out as it goes`
  return pct
}
