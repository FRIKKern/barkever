import type {Note} from './model.ts'
import type {Shelf} from './notebooks.ts'
import type {Search} from './scope.ts'
import {find, terms} from './search.ts'

export type Kind = 'command' | 'notebook' | 'tag' | 'note'
export type Act = 'new' | 'today' | 'rail'
export type Pick = {key: string; kind: Kind; label: string; score: number; to?: Search; act?: Act; detail?: string; note?: Note}
export type Ask = {q: string; here: Search; notes: Note[]; shelf: Shelf; tags: [string, number][]; recents: string[]; canNew: boolean}

const EXACT = 12
const PREFIX = 10
const WORDS = 6
const BODY = 3
const LAST = 1
const NOTES_SHOWN = 8
const PLACES_SHOWN = 5
const RECENTS_SHOWN = 5
const KIND_ORDER: Record<Kind, number> = {command: 0, notebook: 1, tag: 2, note: 3}
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu

type Command = {key: string; label: string; words: string; to?: Search; act?: Act}
const COMMANDS: Command[] = [
  {key: 'new', label: 'New note', words: 'create capture write', act: 'new'},
  {key: 'today', label: 'Today’s note', words: 'daily journal date day', act: 'today'},
  {key: 'tasks', label: 'Tasks board', words: 'todo checklist plan', to: {view: 'tasks'}},
  {key: 'map', label: 'Open the map', words: 'graph overview links visual'},
  {key: 'all', label: 'Go to all notes', words: 'home everything library', to: {}},
  {key: 'rail', label: 'Toggle rail', words: 'links backlinks graph side panel', act: 'rail'},
]

// Labels are typeset with a curly apostrophe (Today’s note) and keyboards type a straight one, so both read as one.
const straight = (s: string) => s.replace(/[\u2018\u2019\u02bc]/g, "'")

const normalized = (title: string) => straight(title.trim().toLowerCase().normalize('NFC').replace(/\s+/g, ' '))

function fit(label: string, words: string, qs: string[], ts: string[]): number {
  const l = normalized(label)
  if (qs.includes(l)) return EXACT
  if (qs.some((q) => l.startsWith(q))) return PREFIX
  const ws = `${l} ${words}`.match(WORD) ?? []
  return ts.every((t) => ws.some((w) => w.startsWith(t))) ? WORDS : 0
}

function tier(n: Note, qs: string[], ts: string[]): number {
  const t = normalized(n.title)
  if (qs.includes(t)) return EXACT
  if (qs.some((q) => t.startsWith(q))) return PREFIX
  return ts.every((x) => t.includes(x)) ? WORDS : BODY
}

const noteTo = ({nb, tag}: Search, n: string): Search => ({...(nb ? {nb} : tag ? {tag} : {}), n})

const notePick = (n: Note, here: Search, score: number): Pick => ({key: `note:${n.id}`, kind: 'note', label: n.title, score, to: noteTo(here, n.id), note: n})

const isHere = (c: Command, {nb, tag, q, n, view}: Search) => (c.key === 'map' || c.key === 'tasks' ? view === c.key : c.key === 'all' && !(nb || tag || q || n || view))

function commands(a: Ask): Command[] {
  return COMMANDS.filter((c) => !isHere(c, a.here) && (c.act === 'new' || c.act === 'today' ? a.canNew : c.key === 'rail' ? !!a.here.n : true)).map((c) => (c.key === 'map' ? {...c, to: {...a.here, view: 'map'}} : c))
}

const commandPick = (c: Command, score: number): Pick => ({key: c.key, kind: 'command', label: c.label, score, ...(c.to ? {to: c.to} : {}), ...(c.act ? {act: c.act} : {})})

function opening(a: Ask): Pick[] {
  const byId = new Map(a.notes.map((n) => [n.id, n]))
  const recent = [...new Set(a.recents)].flatMap((id) => byId.get(id) ?? []).slice(0, RECENTS_SHOWN)
  return [...recent.map((n) => notePick(n, a.here, 0)), ...commands(a).map((c) => commandPick(c, 0))]
}

function notebooks(a: Ask, qs: string[], ts: string[]): Pick[] {
  return [...a.shelf.byId.values()].flatMap((nb) => {
    const score = fit(nb.name, '', qs, ts)
    const parents = a.shelf.path(nb.id).slice(0, -1)
    return score ? [{key: `notebook:${nb.id}`, kind: 'notebook' as const, label: nb.name, score, to: {nb: nb.id}, ...(parents.length ? {detail: parents.join(' / ')} : {})}] : []
  })
}

function tags(a: Ask, qs: string[], ts: string[]): Pick[] {
  return a.tags.flatMap(([t]) => {
    const score = fit(t, '', qs, ts)
    return score ? [{key: `tag:${t}`, kind: 'tag' as const, label: `#${t}`, score, to: {tag: t}}] : []
  })
}

const best = (picks: Pick[], count: number) => picks.sort((x, y) => y.score - x.score).slice(0, count)

export function rank(a: Ask): {picks: Pick[]; marks: string[]} {
  const ts = terms(straight(a.q))
  if (!ts.length) return {picks: opening(a), marks: []}
  const qs = [ts.join(' '), normalized(a.q)]
  const found = find(a.notes, a.q)
  const notes = best(found.notes.map((n) => notePick(n, a.here, tier(n, qs, ts))), NOTES_SHOWN)
  const cmds = commands(a).flatMap((c) => {
    const score = fit(c.label, c.words, qs, ts)
    return score ? [commandPick(c, score)] : []
  })
  const picks = [...cmds, ...best(notebooks(a, qs, ts), PLACES_SHOWN), ...best(tags(a, qs, ts), PLACES_SHOWN), ...notes]
  picks.sort((x, y) => y.score - x.score || KIND_ORDER[x.kind] - KIND_ORDER[y.kind])
  const typed = a.q.trim()
  const hits = found.notes.length
  if (!hits) return {picks, marks: found.marks}
  const all: Pick = {key: 'search', kind: 'command', label: `Search all notes for “${typed}”`, detail: `${hits} note${hits === 1 ? '' : 's'}`, score: LAST, to: {q: typed}}
  return {picks: [...picks, all], marks: found.marks}
}
