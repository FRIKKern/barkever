import {titleIn, wikilinks, type Library, type Note, type Title} from './model.ts'
import {tagKey} from './scope.ts'

export type Links = {
  byId: Map<string, Note>
  title: Title
  outs: (id: string) => string[]
  backs: (id: string) => string[]
  degree: (id: string) => number
  sharesTag: (id: string, max: number) => string[]
  total: number
}

export function indexLinks({notes}: Library): Links {
  const byId = new Map(notes.map((n) => [n.id, n]))
  const out = new Map(notes.map((n) => [n.id, [...new Set([...n.links, ...wikilinks(n.blocks)])].filter((t) => t !== n.id && byId.has(t))]))
  const back = new Map<string, string[]>()
  for (const [from, tos] of out) for (const to of tos) back.set(to, [...(back.get(to) ?? []), from])
  const outs = (id: string) => out.get(id) ?? []
  const backs = (id: string) => back.get(id) ?? []
  const degree = (id: string) => new Set([...outs(id), ...backs(id)]).size
  function sharesTag(id: string, max: number) {
    const n = byId.get(id)
    if (!n?.tags.length) return []
    const skip = new Set([id, ...outs(id), ...backs(id)])
    // A tag is the same tag in any case or accent form (sameTag in scope.ts), and counts once however often a note spells it.
    const mine = new Set(n.tags.map(tagKey))
    const shared = (m: Note) => new Set(m.tags.map(tagKey).filter((k) => mine.has(k))).size
    return notes
      .flatMap((m) => {
        const s = skip.has(m.id) ? 0 : shared(m)
        return s ? [{id: m.id, s: s + (m.notebook === n.notebook ? 0.5 : 0) + degree(m.id) * 0.1}] : []
      })
      .sort((a, b) => b.s - a.s || a.id.localeCompare(b.id))
      .slice(0, max)
      .map((x) => x.id)
  }
  return {byId, title: titleIn(byId), outs, backs, degree, sharesTag, total: [...out.values()].reduce((s, l) => s + l.length, 0)}
}
