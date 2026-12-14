import {db, deviceId, forgetReplica, NOTE_STORES, stored, type Entry} from './db'
import {rawOf, toRow, withRaw, type NotebookDoc, type NoteDoc} from './note'
import {holds} from './malformed'
import {sameContent} from './merge'
import {move, tagsTo, tickAt} from './organize'
import {notify} from './bus'
import {failed, forgetJot, forgetJournal, forgetOldMarks, jotJoined, jotted, replayedHere, unjot, unjotReplayed, type Jot, type Jotted, type Step} from './journal'
import {mergeLocal} from './merge'
import {dismiss, keep} from './resolve'
import {empty, madeKey, markMade, unmark} from './made'
import {emptyParagraph, holdsNothing, type Block} from '../lib/model'
import type {Day} from '../lib/today'

const now = () => new Date().toISOString()

export class ReadOnlyNote extends Error {
  constructor(id: string) {
    super(`${id} could not be read, so what Barkpark has of it stays as it is`)
  }
}

type Change = (note: NoteDoc | undefined, entry: Entry | undefined, notebooks: NotebookDoc[]) => {note: NoteDoc | null; entry: Entry | null} | null

async function write(id: string, change: Change, mode?: 'adopt' | 'drop'): Promise<number | undefined> {
  const tx = (await db()).transaction([...NOTE_STORES, 'notebooks', ...(mode === 'drop' ? ['meta'] as const : [])] as const, 'readwrite')
  const [notes, rows, outbox] = [tx.objectStore('notes'), tx.objectStore('rows'), tx.objectStore('outbox')]
  const [local, entry] = await Promise.all([notes.get(id), outbox.get(id)])
  const meta = mode === 'drop' ? tx.objectStore('meta') : undefined
  let blankJot: Jotted | undefined
  if (meta) {
    if (!local || local.trashed || !empty(local) || (local._rev && (await meta.get(madeKey(id))) !== true)) return tx.done.then(() => undefined)
    blankJot = jottedOf(id)
    if (owesWords(id) || (blankJot && holdsWords(blankJot))) return tx.done.then(() => undefined)
  }
  const next = change(local && stored(local), entry, local ? [] : await tx.objectStore('notebooks').getAll())
  if (!next) return tx.done.then(() => local && (local._gen ?? 0))
  if (local && next.note && holds(next.note, next.entry) && !sameContent(stored(local), next.note)) throw new ReadOnlyNote(id)
  const gen = mode === 'adopt' ? (local?._gen ?? 0) + 1 : local?._gen
  await Promise.all([
    ...(next.note ? [notes.put({...withRaw(next.note, rawOf(local)), _gen: gen}), rows.put(toRow(next.note))] : [notes.delete(id), rows.delete(id)]),
    next.entry ? outbox.put(next.entry) : outbox.delete(id),
    ...(meta ? [meta.delete(madeKey(id))] : []),
    tx.done,
  ])
  if (blankJot) unjotReplayed(id, blankJot.seq, false)
  notify({kind: 'local', ids: [id]})
  return next.note ? (gen ?? 0) : undefined
}

const bump = (id: string, before: NoteDoc | null, entry: Entry | undefined, extra: Partial<Entry> = {}): Entry =>
  entry ? {...entry, failed: undefined, ...extra, v: entry.v + 1} : {id, base: before?._rev ? before : null, v: 1, at: Date.now(), ...extra}

type Edit = (note: NoteDoc, server: NoteDoc | null) => NoteDoc

const edited =
  (id: string, change: Edit): Change =>
  (note, entry) => {
    if (!note) return null
    const next = change(note, entry ? entry.base : note._rev ? note : null)
    return next === note ? null : {note: {...next, _updatedAt: now()}, entry: bump(id, note, entry)}
  }

const edit = (id: string, change: Edit, mode?: 'adopt') => write(id, edited(id, change), mode)

const jottedOf = (id: string) => jotted().find(([each]) => each === id)?.[1]

const withTitle = (title: string) => (n: NoteDoc) => ({...n, title})

const typed = (n: NoteDoc, server: NoteDoc | null, shown: Partial<NoteDoc>, after: Partial<NoteDoc>) => mergeLocal(n, shown, after, now(), `local-${crypto.randomUUID()}`, deviceId(), server)

const overTitle = (shown: string, title: string): Edit => (n, server) => typed(n, server, {title: shown}, {title})

const withBody = (base: Block[], after: Block[]): Edit => (n, server) => typed(n, server, {body: {...n.body, blocks: base}}, {body: {...n.body, blocks: after}})

type Owed = {seq: number; patch: Jot}

const owed = new Map<string, Owed[]>()

const isTitle = (p: Jot) => p.title !== undefined

// A failed edit joins the one before it only where the journal joined their steps, so the owed list and the journal
// stay one to one and a run of failed saves stays one retry per field. An edit another tab already replayed has no
// step left to join, so it stays its own edit, and the replay's mark keeps it from applying again.
function owe(list: Owed[], seq: number, p: Jot, joined?: number): Owed[] {
  const last = joined === undefined ? undefined : list.find((o) => o.seq === joined)
  if (!last) return [...list, {seq, patch: p}]
  const patch = isTitle(p) ? {shown: last.patch.shown, title: p.title} : {base: last.patch.base, after: p.after}
  return [...list.filter((o) => o !== last), {seq, patch}]
}

const editFor = ({patch: p}: Owed): Edit => (isTitle(p) ? overTitle(p.shown ?? '', p.title!) : withBody(p.base!, p.after!))

export const owesWords = (id: string) => owed.has(id)

export const owedEdits = (id: string) => owed.get(id)?.length ?? 0

// How many body blocks the owed edits would write, so a test can see that a joined edit does not grow on each join.
export const owedBlocks = (id: string) => (owed.get(id) ?? []).reduce((n, o) => n + (o.patch.after?.length ?? 0), 0)

const owedTitles = new Set<string>()

export const owesTitle = (id: string) => owedTitles.has(id)

const applied = (j: Jotted): Edit => (n, server) => {
  const titled = (j.titles ?? []).reduce((m, t) => (t.shown === undefined ? withTitle(t.title)(m) : overTitle(t.shown, t.title)(m, server)), n)
  return (j.steps ?? []).reduce((m, s) => withBody(s.base, s.after)(m, server), titled)
}

const addsWords = ({base, after}: Step) => after.some((b) => !holdsNothing(b) && !base.some((x) => JSON.stringify(x) === JSON.stringify(b)))

const holdsWords = (j: Jotted) => (j.titles ?? []).some((t) => t.title.trim() && t.title !== t.shown) || (j.steps ?? []).some(addsWords)

const LATE_SAVE_MS = 5000
const deletedAt = new Map<string, number>()
const justDeleted = (id: string) => Date.now() - (deletedAt.get(id) ?? -Infinity) < LATE_SAVE_MS

const nameOf = (nb: NotebookDoc) => nb.name?.trim() ?? ''

function homeFor(notebooks: NotebookDoc[]) {
  const home = notebooks.find((nb) => nameOf(nb).toLowerCase() === 'inbox') ?? notebooks.filter((nb) => !notebooks.some((x) => x._id === nb.parent?._ref)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))[0]
  return home && {_type: 'reference' as const, _ref: home._id}
}

const restore = (id: string, j: Jotted | undefined, entry: Entry | undefined, notebooks: NotebookDoc[]) => {
  const home = homeFor(notebooks)
  return entry?.delete || justDeleted(id) || !j || !holdsWords(j)
    ? null
    : {
        note: applied(j)({_id: id, _type: 'note', ...(home && {notebook: home}), title: j.titles?.[0]?.shown ?? '', tags: [], links: [], body: {blocks: j.steps?.[0]?.base ?? [emptyParagraph(`${id}-p0`)]}, _updatedAt: now()}, null),
        entry: bump(id, null, entry, {home}),
      }
}

async function journaled(id: string, patch: Jot) {
  const {seq, joined} = jotJoined(id, patch)
  const owing = () => owe(owed.get(id) ?? [], seq, patch, joined)
  let out: NoteDoc | undefined
  let back: Jotted | undefined
  try {
    await write(id, (note, entry, notebooks) => {
      if (note) {
        const replayed = replayedHere(id)
        return edited(id, (before, server) => (out = owing().filter((o) => !replayed.has(o.seq)).reduce((n, o) => editFor(o)(n, server), before)))(note, entry, notebooks)
      }
      const j = jottedOf(id)
      const next = restore(id, j, entry, notebooks)
      if (next) back = j
      return next
    })
  } catch (e) {
    if (!(e instanceof ReadOnlyNote)) owed.set(id, owing())
    failed(seq)
    if (patch.title !== undefined) owedTitles.add(id)
    throw e
  }
  owed.delete(id)
  owedTitles.delete(id)
  if (back) unjotReplayed(id, back.seq, true)
  unjot(id, seq)
  return out
}

export const editTitle = (id: string, shown: string, title: string) => journaled(id, {shown, title})

export const moveNote = (id: string, from: string | null, to: string) => edit(id, (n, server) => typed(n, server, ...move(n, from, to)))

export const retag = (id: string, shown: string[], tags: string[]) => edit(id, (n, server) => typed(n, server, ...tagsTo(shown, tags)))

export const tick = (id: string, box: string) => edit(id, (n) => tickAt(n, box))

const toTrash: Edit = (n) => n.trashed ? n : {...n, trashed: now()}

export const trashNote = (id: string) => edit(id, toTrash)

export const restoreNote = (id: string) => edit(id, (note) => {
  if (!note.trashed) return note
  const {trashed: _, ...n} = note
  return n
})

// Where a note stands after a write that failed: still in Trash, out of it, or unknown when it cannot be read.
export async function trashState(id: string): Promise<'trash' | 'out' | undefined> {
  try {
    return (await (await db()).get('notes', id))?.trashed ? 'trash' : 'out'
  } catch {
    return undefined
  }
}

export const savedTitle = async (id: string) => (await (await db()).get('notes', id))?.title ?? ''

// True when this write removed the version. False when it was already gone, because another device or tab resolved
// it first, so the caller must not say that this press kept or dismissed it.
const acted = (id: string, change: Edit, mode?: 'adopt') => {
  let did = false
  return edit(id, (n, server) => {
    const next = change(n, server)
    did = next !== n
    return next
  }, mode).then(() => did)
}

export const keepVersion = (id: string, key: string, shown: Pick<NoteDoc, 'title' | 'body'>) => acted(id, (n, server) => keep(n, key, shown, now(), `local-${crypto.randomUUID()}`, deviceId(), server), 'adopt')

export const dismissVersion = (id: string, key: string) => acted(id, (n) => dismiss(n, key))

export async function editBody(id: string, base: Block[], after: Block[]) {
  const out = await journaled(id, {base, after})
  return out?.body?.blocks
}

let replaying: Promise<void> | undefined

export function replayJournal() {
  replaying ??= (async () => {
    await db()
    forgetOldMarks()
    for (const [id] of jotted()) {
      let seq = 0
      let wrote = false
      try {
        await write(id, (note, entry, notebooks) => {
          const j = jottedOf(id)
          if (!j) return null
          seq = j.seq
          const next = note ? edited(id, applied(j))(note, entry, notebooks) : restore(id, j, entry, notebooks)
          wrote = !!next
          return next
        })
      } catch (e) {
        if (e instanceof ReadOnlyNote) continue
        throw e
      }
      if (seq) unjotReplayed(id, seq, wrote)
    }
  })().catch((error) => {
    replaying = undefined
    throw error
  })
  return replaying
}

type Fresh = {id: string; notebook: string; blockId: string; tags?: string[]; title?: string}

const fresh = ({id, notebook, blockId, tags = [], title = ''}: Fresh): NoteDoc => ({_id: id, _type: 'note', title, notebook: {_type: 'reference', _ref: notebook}, tags, links: [], body: {blocks: [emptyParagraph(blockId)]}, _updatedAt: now()})

export async function createNote(n: Fresh) {
  await markMade(n.id)
  await write(n.id, () => ({note: fresh(n), entry: null}))
}

export async function makeDay(day: Day) {
  let made = false
  await write(day.id, (note, entry) => (note || entry ? null : ((made = true), {note: fresh(day), entry: null})))
  if (made) await markMade(day.id)
  if ((await (await db()).get('notes', day.id))?.trashed) await restoreNote(day.id)
}

const erased =
  (id: string): Change =>
  (note, entry) => {
    if (!note) return null
    if (!note._rev && !entry?.sent?.length) return {note: null, entry: null}
    return {note: null, entry: bump(id, note, entry, {delete: true})}
  }

async function forget(id: string) {
  owed.delete(id)
  owedTitles.delete(id)
  deletedAt.set(id, Date.now())
  forgetJot(id)
  await unmark(id)
}

export async function deleteNote(id: string) {
  await write(id, erased(id))
  await forget(id)
}

export const deleteBlankDraft = (id: string) => write(id, erased(id), 'drop')

export async function deleteForever(id: string): Promise<boolean> {
  let gone = false
  await write(id, (note, entry, notebooks) => ((gone = !!note?.trashed) ? erased(id)(note, entry, notebooks) : null))
  if (gone) await forget(id)
  return gone
}

export async function forgetDevice() {
  forgetJournal()
  await forgetReplica()
}
