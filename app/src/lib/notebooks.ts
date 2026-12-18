import {NOTEBOOK_COLOURS} from '../styles/tokens.ts'
import type {Notebook} from './model.ts'

export type Shelf = {
  byId: Map<string, Notebook>
  roots: Notebook[]
  children: (id: string) => Notebook[]
  scope: (id: string) => string[]
  colour: (id: string | null) => string
  path: (id: string | null) => string[]
}

export function shelve(notebooks: Notebook[]): Shelf {
  const byId = new Map(notebooks.map((nb) => [nb.id, nb]))
  const sorted = [...notebooks].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const index = new Map(sorted.map((nb, i) => [nb.id, i]))
  const parents = new Map<string, string>()
  for (const nb of sorted) if (nb.parent && byId.has(nb.parent)) parents.set(nb.id, nb.parent)
  const checked = new Set<string>()
  for (const id of byId.keys()) {
    const trail = new Set<string>()
    let at: string | undefined = id
    while (at !== undefined && !checked.has(at) && !trail.has(at)) {
      trail.add(at)
      at = parents.get(at)
    }
    while (at !== undefined && trail.has(at) && parents.has(at)) {
      const parent = parents.get(at)
      parents.delete(at)
      at = parent
    }
    for (const seen of trail) checked.add(seen)
  }
  // The list shows a stack and the notebooks in it, so one nested deeper hangs in its top stack.
  const top = (id: string) => {
    let at = id
    while (parents.has(at)) at = parents.get(at)!
    return at
  }
  for (const [id, root] of [...parents.keys()].map((id) => [id, top(id)] as const)) parents.set(id, root)
  const children = (id: string) => sorted.filter((nb) => parents.get(nb.id) === id)
  return {
    byId,
    roots: sorted.filter((nb) => !parents.has(nb.id)),
    children,
    scope: (id) => [id, ...children(id).map((c) => c.id)],
    colour: (id) => (id && index.has(id) ? `var(--nb-${(index.get(id)! % NOTEBOOK_COLOURS) + 1})` : 'var(--c-faint)'),
    path: (id) => {
      const nb = id ? byId.get(id) : undefined
      if (!nb) return []
      const parent = parents.get(nb.id)
      return parent ? [byId.get(parent)!.name, nb.name] : [nb.name]
    },
  }
}
