import {snippet, titleIn, UNTITLED, type Note, type Title} from './model.ts'
import {newest, straight, terms} from './search.ts'

export type Candidate = {title: string; id: string; type: string}
export type Preview = {title: string; excerpt: string; subtitle: string; missing?: true}
export type Resolved = {title: string} | {missing: true}
export type Linker = {pick: (query: string) => Candidate[]; preview: (id: string) => Preview; resolve: (id: string) => Resolved; title: Title}
type Named = (id: string | null) => string

export const PICKS = 8

const titleMatch = (text: string) => straight(text.trim().replace(/\s+/g, ' ').toLowerCase().normalize())

export function linkCandidates(notes: Note[], from: string, query: string, notebook: Named): Candidate[] {
  const exact = titleMatch(query)
  const ts = terms(exact)
  const q = ts.join(' ')
  return notes
    .flatMap((n) => {
      if (n.id === from) return []
      const title = titleMatch(n.title)
      if (!title || !ts.every((t) => title.includes(t))) return []
      // q drops a leading #, so a title that is what was typed but the # is typed whole too (as the palette ranks it), after
      // one that holds the # itself, and a title that starts with what was typed, # and all, is a prefix match too.
      return [{n, rank: title === exact ? 0 : title === q ? 1 : title.startsWith(q) || title.startsWith(exact) ? 2 : 3}]
    })
    .sort((a, b) => a.rank - b.rank || newest(a.n, b.n))
    .slice(0, PICKS)
    .map(({n}) => ({title: n.title, id: n.id, type: notebook(n.notebook)}))
}

export const DELETED: Preview = {title: 'Deleted note', excerpt: 'This note was deleted, so the link goes nowhere.', subtitle: '', missing: true}

export function linkPreview(byId: Map<string, Note>, id: string, notebook: Named): Preview {
  const n = byId.get(id)
  return n ? {title: n.title || UNTITLED, excerpt: snippet(n, titleIn(byId)), subtitle: notebook(n.notebook)} : DELETED
}

export function linkTitle(byId: Map<string, Note>, id: string): Resolved {
  const title = titleIn(byId)(id)
  return title ? {title} : {missing: true}
}
