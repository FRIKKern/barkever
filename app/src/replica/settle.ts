import {db, deviceId, NOTE_STORES, stored, type Entry, type Failure, type LocalNote} from './db'
import {baseFor, preserveBlind, reconcile, sameContent} from './merge'
import {readAgain} from './malformed'
import {rawOf, toRow, withRaw, type Doc, type DocType, type NoteDoc, type NotebookDoc} from './note'
import {notify} from './bus'
import {madeKey, touchedByOthers} from './made'
import {writerOf} from './sign'
import {dayStart} from '../lib/today'

type Verdict = 'apply' | 'skip' | 'suspect'
export type Decide = (known: string | undefined) => Verdict

export const casOn = (expected: string | undefined): Decide => (known) => (known === expected ? 'apply' : 'skip')

const knownOf = (entry: Entry | undefined, rev: string | undefined) => (entry ? entry.base?._rev : rev)

export async function knownRevs(type: DocType): Promise<Map<string, string | undefined>> {
  const d = await db()
  if (type === 'notebook') return new Map((await d.getAll('notebooks')).map((nb) => [nb._id, nb._rev]))
  const [rows, outbox] = await Promise.all([d.getAll('rows'), d.getAll('outbox')])
  const known = new Map(rows.map((r) => [r.id, r.rev]))
  for (const e of outbox) known.set(e.id, e.base?._rev)
  return known
}

async function settleNotebook(id: string, theirs: NotebookDoc | null, decide: Decide): Promise<Verdict> {
  const tx = (await db()).transaction('notebooks', 'readwrite')
  const verdict = decide((await tx.store.get(id))?._rev)
  if (verdict === 'apply') void (theirs ? tx.store.put(theirs) : tx.store.delete(id))
  await tx.done
  return verdict
}

async function settleNote(id: string, theirs: NoteDoc | null, decide: Decide, announce: boolean): Promise<Verdict> {
  const tx = (await db()).transaction([...NOTE_STORES, 'meta'] as const, 'readwrite')
  const [notes, rows, outbox] = [tx.objectStore('notes'), tx.objectStore('rows'), tx.objectStore('outbox')]
  const [note, entry] = await Promise.all([notes.get(id), outbox.get(id)])
  const known = knownOf(entry, note?._rev)
  const verdict = decide(known)
  if (verdict !== 'apply') return tx.done.then(() => verdict)
  if (entry && known !== undefined && known === theirs?._rev) return tx.done.then(() => verdict)
  const show = (next: NoteDoc | null) => {
    if (!next) {
      void notes.delete(id)
      void rows.delete(id)
      return
    }
    const moved = !note || !sameContent(note, next)
    void notes.put({...withRaw(next, rawOf(theirs)), _gen: (note?._gen ?? 0) + (moved ? 1 : 0)})
    void rows.put(toRow(next))
  }
  const at = Date.now()
  const timestamp = new Date(at).toISOString()
  const me = deviceId()
  const mine = note && stored(note)
  const landed = theirs?.by !== entry?.base?.by ? entry?.sent?.find((n) => n.by === theirs?.by) : undefined
  const previous = landed ?? (entry ? entry.base : mine)
  const base = entry ? baseFor(entry.base, entry.sent ?? [], theirs) : null
  const reconciled = entry ? reconcile(base ?? dayStart(id) ?? (entry.home ? {_id: entry.id, _type: 'note', notebook: entry.home} : null), mine ?? null, theirs, timestamp, me) : theirs
  const merged = previous && mine && theirs && reconciled && writerOf(previous) === me && !writerOf(theirs)
    ? preserveBlind(previous, theirs, reconciled, timestamp, me, mine)
    : reconciled
  const settled = merged && theirs ? sameContent(merged, theirs) : merged === theirs
  const rebased = known !== theirs?._rev
  if (settled) {
    if (entry) void outbox.delete(id)
    show(theirs)
  } else {
    void outbox.put({...(entry ?? {id, v: 1, at}), ...(rebased && {sent: undefined, failed: undefined}), base: theirs, delete: merged ? undefined : true})
    show(merged && {...merged, _id: id, _type: 'note', _rev: theirs?._rev})
  }
  if (touchedByOthers(theirs, me)) void tx.objectStore('meta').delete(madeKey(id))
  await tx.done
  if (!settled && (merged !== reconciled || (rebased && entry?.failed))) notify({kind: 'remote', ids: [id], queued: true})
  else if (announce) notify({kind: 'remote', ids: [id]})
  return verdict
}

export async function settle(type: DocType, id: string, theirs: Doc | null, decide: Decide, announce = true): Promise<Verdict> {
  if (type === 'notebook') {
    const verdict = await settleNotebook(id, theirs as NotebookDoc | null, decide)
    if (verdict === 'apply' && announce) notify({kind: 'remote', ids: [id]})
    return verdict
  }
  return settleNote(id, theirs as NoteDoc | null, decide, announce)
}

export async function ack(sent: Entry, doc: NoteDoc | null): Promise<void> {
  const tx = (await db()).transaction(NOTE_STORES, 'readwrite')
  const [notes, rows, outbox] = [tx.objectStore('notes'), tx.objectStore('rows'), tx.objectStore('outbox')]
  const [note, entry] = await Promise.all([notes.get(sent.id), outbox.get(sent.id)])
  if (!entry || entry.base?._rev !== sent.base?._rev) return tx.done
  if (entry.v !== sent.v) {
    void outbox.put({...entry, base: doc, sent: undefined, failed: undefined})
    if (note && doc) void notes.put(readAgain(note, entry.base, doc))
  } else {
    void outbox.delete(sent.id)
    if (doc) {
      void notes.put({...doc, _gen: note?._gen} satisfies LocalNote)
      void rows.put(toRow(doc))
    }
  }
  await tx.done
  notify({kind: 'remote', ids: [sent.id]})
}

const RETRY_MS = 2000
const RETRY_MAX_MS = 5 * 60_000

export async function fail(sent: Entry, why: string, refused?: boolean): Promise<void> {
  const tx = (await db()).transaction('outbox', 'readwrite')
  const entry = await tx.store.get(sent.id)
  if (!entry || entry.v !== sent.v || entry.base?._rev !== sent.base?._rev) return tx.done
  const n = (entry.failed?.n ?? 0) + 1
  const failed: Failure = {n, retryAt: refused ? Infinity : Date.now() + Math.min(RETRY_MS * 2 ** (n - 1), RETRY_MAX_MS), why}
  void tx.store.put({...entry, failed})
  await tx.done
  const next = refused ? 'held until the note changes' : `next in ${Math.round((failed.retryAt - Date.now()) / 1000)} s`
  console.warn(`sync: ${sent.id} did not reach Barkpark (${why}); attempt ${n}, ${next}`)
  notify({kind: 'remote', ids: [sent.id]})
}
