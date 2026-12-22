import type {Block} from '../lib/model'
import {replicaKey} from './db'

export type Step = {seq: number; tab?: string; base: Block[]; after: Block[]}
type TitleStep = {seq: number; tab?: string; shown?: string; title: string}
type Replayed = {seq: number; tab: string; at: number}
export type Jotted = {seq: number; titles?: TitleStep[]; steps?: Step[]; replayed?: Replayed[]}
type Stored = Jotted & {title?: string; titleSeq?: number}
export type Jot = {shown?: string; title?: string; base?: Block[]; after?: Block[]}
type Journal = Record<string, Jotted>

const key = (replica = replicaKey()) => `${replica}-journal`
const THIS_TAB = crypto.randomUUID()
let lastSeq = 0

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const sequence = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const optionalText = (value: unknown) => value === undefined || typeof value === 'string'
const blocks = (value: unknown) => Array.isArray(value) && value.every((b) => record(b) && typeof b.id === 'string' && typeof b.type === 'string')
const step = (s: unknown): s is Step => record(s) && sequence(s.seq) && optionalText(s.tab) && blocks(s.base) && blocks(s.after)
const titleStep = (t: unknown): t is TitleStep => record(t) && sequence(t.seq) && optionalText(t.tab) && optionalText(t.shown) && typeof t.title === 'string'
const replayMark = (r: unknown): r is Replayed => record(r) && sequence(r.seq) && typeof r.tab === 'string' && typeof r.at === 'number' && Number.isFinite(r.at)
const valid = <T>(items: unknown, check: (item: unknown) => item is T) => Array.isArray(items) ? items.filter(check) : []

function upgraded(raw: Record<string, unknown>): Jotted | undefined {
  const titles = valid(raw.titles, titleStep)
  const steps = valid(raw.steps, step)
  const replayed = valid(raw.replayed, replayMark)
  let seq = sequence(raw.seq) ? raw.seq : 0
  const titleSeq = sequence(raw.titleSeq) ? raw.titleSeq : seq
  if (titleSeq && typeof raw.title === 'string' && !titles.some((t) => t.seq === titleSeq)) titles.push({seq: titleSeq, title: raw.title})
  for (const list of [titles, steps, replayed]) for (const item of list) seq = Math.max(seq, item.seq)
  return compact({seq, titles, steps, replayed})
}

function readableByLastVersion(j: Jotted): Stored {
  const last = j.titles?.at(-1)
  return last ? {...j, title: last.title, titleSeq: last.seq} : j
}

function load(): Journal {
  const journal: Journal = Object.create(null)
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key()) ?? '{}')
    if (!record(stored)) return journal
    for (const [id, raw] of Object.entries(stored)) {
      const entry = record(raw) && upgraded(raw)
      if (entry) journal[id] = entry
    }
  } catch {}
  return journal
}

// Only for lists nothing could be read from: whatever is in them is lost words.
const unread = (list: unknown) => list !== undefined && (!Array.isArray(list) || list.length > 0)

// Whether a journal this tab may not own holds words that never reached the database. Unlike load(), which starts afresh
// from what it can read, it throws when the answer depends on something it can't read. The error never quotes the journal.
export function journalHolds(replica: string): boolean {
  const kept = localStorage.getItem(key(replica))
  if (kept === null) return false
  let stored: unknown
  try {
    stored = JSON.parse(kept)
  } catch {}
  if (!record(stored)) throw new Error('the journal could not be read')
  let broken = false
  for (const raw of Object.values(stored)) {
    const entry = record(raw) ? upgraded(raw) : undefined
    if (entry?.titles?.length || entry?.steps?.length) return true
    broken ||= !record(raw) || raw.title !== undefined || unread(raw.titles) || unread(raw.steps)
  }
  if (broken) throw new Error('an entry in the journal could not be read')
  return false
}

function save(j: Journal): boolean {
  try {
    if (Object.keys(j).length) localStorage.setItem(key(), JSON.stringify(Object.fromEntries(Object.entries(j).map(([id, e]) => [id, readableByLastVersion(e)]))))
    else localStorage.removeItem(key())
    return true
  } catch {
    return false
  }
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const failedHere = new Set<number>()

export const failed = (seq: number) => void failedHere.add(seq)

// A step that carries on from this tab's last one, which this tab saw fail, replaces it and keeps its base, so a run of
// failed saves stays one step. A step still in flight may land, so nothing joins it. `joined` names the seq it replaced.
function extend<T extends {seq: number; tab?: string}>(list: T[], carriesOn: (last: T) => boolean, make: (last?: T) => T): {list: T[]; joined?: number} {
  const last = list.at(-1)
  return last && last.tab === THIS_TAB && failedHere.has(last.seq) && carriesOn(last) ? {list: [...list.slice(0, -1), make(last)], joined: last.seq} : {list: [...list, make()]}
}

export function jotJoined(id: string, {shown, title, base, after}: Jot): {seq: number; joined?: number} {
  const j = load()
  const was = j[id] ?? {seq: 0}
  const seq = (lastSeq = Math.max(was.seq + 1, Date.now(), lastSeq + 1))
  const titles = title !== undefined ? extend(was.titles ?? [], (last) => last.title === shown && shown !== undefined, (last) => ({seq, tab: THIS_TAB, shown: last?.shown ?? shown, title})) : undefined
  const steps = base && after ? extend(was.steps ?? [], (last) => same(last.after, base), (last) => ({seq, tab: THIS_TAB, base: last?.base ?? base, after})) : undefined
  j[id] = {...was, seq, ...(titles && {titles: titles.list}), ...(steps && {steps: steps.list})}
  const stored = save(j)
  return {seq, joined: stored ? (titles ?? steps)?.joined : undefined}
}

export const jot = (id: string, patch: Jot): number => jotJoined(id, patch).seq

function compact({seq, titles, steps, replayed}: Jotted): Jotted | undefined {
  if (titles?.length || steps?.length || replayed?.length) return {seq, ...(titles?.length && {titles}), ...(steps?.length && {steps}), ...(replayed?.length && {replayed})}
}

function put(j: Journal, id: string, entry: Jotted) {
  const kept = compact(entry)
  if (kept) j[id] = kept
  else delete j[id]
}

// A step this tab replays for another live tab leaves a mark, so that tab skips the step in its owed retries instead of
// applying it again over what the person did since. A lost mark only means the step applies again, as before marks.
function drop(id: string, seq: number, gone: (tab?: string) => boolean, mark = false) {
  const j = load()
  const was = j[id]
  if (!was) return
  const at = Date.now()
  const dropped = (s: {seq: number; tab?: string}) => s.seq <= seq && gone(s.tab)
  const marks = mark ? [...(was.titles ?? []), ...(was.steps ?? [])].filter((s) => dropped(s) && s.tab && s.tab !== THIS_TAB).map((s) => ({seq: s.seq, tab: s.tab!, at})) : []
  const kept = (was.replayed ?? []).filter((r) => mark || r.tab !== THIS_TAB || r.seq > seq)
  put(j, id, {seq: was.seq, titles: was.titles?.filter((t) => !dropped(t)), steps: was.steps?.filter((s) => !dropped(s)), replayed: [...kept, ...marks]})
  save(j)
}

export const unjot = (id: string, seq: number) => drop(id, seq, (tab) => tab === THIS_TAB)

export const unjotReplayed = (id: string, seq: number, applied: boolean) => drop(id, seq, () => true, applied)

export const replayedHere = (id: string) => new Set((load()[id]?.replayed ?? []).filter((r) => r.tab === THIS_TAB).map((r) => r.seq))

const KEEP_MARKS_MS = 24 * 60 * 60 * 1000

export function forgetOldMarks() {
  const j = load()
  const at = Date.now()
  const old = (r: Replayed) => at - r.at >= KEEP_MARKS_MS
  if (!Object.values(j).some((e) => e.replayed?.some(old))) return
  for (const [id, e] of Object.entries(j)) put(j, id, {...e, replayed: e.replayed?.filter((r) => !old(r))})
  save(j)
}

export function forgetJot(id: string) {
  const j = load()
  delete j[id]
  save(j)
}

export const jotted = (): [string, Jotted][] => Object.entries(load()).filter(([, j]) => j.titles?.length || j.steps?.length)

export function forgetJournal() {
  save({})
}
