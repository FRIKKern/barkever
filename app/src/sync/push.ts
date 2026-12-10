import {db, deviceId, stored, type Entry} from '../replica/db'
import {ack, fail} from '../replica/settle'
import {same, sameContent} from '../replica/merge'
import {sign, writerOf} from '../replica/sign'
import {bare, content, malformedIn, NOTE_FIELDS, type NoteDoc} from '../replica/note'
import {pushMutations} from './remote'
import {refetch} from './check'
import {withSyncDeadline} from './deadline'
import {readServerDoc} from './document-fields'

const BATCH = 50
const ROUNDS = 5
const SENT = 8
const STALE = new Set([404, 409, 412])

type Mutation = {create?: object; patch?: {set: object; unset?: string[]}}
type Planned = {e: Entry; m: object | null; held?: true}

const HELD = 'Barkpark sent a field of this note that could not be read; held until it sends one that can'

const sentFields = (m: object) => {
  const {create, patch} = m as Mutation
  return create ? Object.keys(create) : [...Object.keys(patch?.set ?? {}), ...(patch?.unset ?? [])]
}

export const remember = (sent: NoteDoc[], note: NoteDoc) => (sent.some((x) => sameContent(x, note)) ? sent : [...sent, note].slice(-SENT))

const changedFields = (e: Entry, base: NoteDoc, note: NoteDoc) => NOTE_FIELDS.filter((f) => [base, ...(e.sent ?? [])].some((x) => !same(note[f], x[f])))

function forPush(e: Entry, note: NoteDoc): NoteDoc {
  const base = e.base
  if (base && !writerOf(base) && changedFields(e, base, note).every((f) => f === 'conflicts')) return {...note, by: base.by}
  return sign(note, deviceId())
}

export function mutationFor(e: Entry, note: NoteDoc | undefined): object | null {
  if (e.delete) return e.base ? {delete: {id: e.id, type: 'note', force: true, ifRevisionID: e.base._rev}} : null
  if (!note) return null
  const malformed = malformedIn(note)
  if (!e.base) return {create: {...Object.fromEntries(Object.entries(content(note)).filter(([f]) => !malformed.includes(f))), _id: e.id, _type: 'note'}}
  const base = e.base
  const changed = changedFields(e, base, note).filter((f) => !malformed.includes(f))
  const unset = changed.filter((f) => note[f] === undefined)
  const set = Object.fromEntries(changed.filter((f) => note[f] !== undefined).map((f) => [f, note[f]]))
  return changed.length ? {patch: {id: e.id, type: 'note', set: {...set, by: note.by}, ...(unset.length && {unset}), ifRevisionID: base._rev}} : null
}

async function prepare(ids: string[]): Promise<Planned[]> {
  const tx = (await db()).transaction(['notes', 'outbox'], 'readwrite')
  const [notes, outbox] = [tx.objectStore('notes'), tx.objectStore('outbox')]
  const plan: Planned[] = []
  for (const id of ids) {
    const [e, local] = await Promise.all([outbox.get(id), notes.get(id)])
    if (!e) continue
    const note = local && forPush(e, stored(local))
    const m = mutationFor(e, note)
    if (!m && note && !e.delete && e.base && changedFields(e, e.base, note).length) {
      plan.push({e, m, held: true})
      continue
    }
    const sent = m && note && !e.delete ? {...e, sent: remember(e.sent ?? [], note)} : e
    if (sent !== e) void outbox.put(sent)
    plan.push({e: sent, m})
  }
  await tx.done
  return plan
}

async function healed(sent: Entry[], signal?: AbortSignal): Promise<boolean> {
  await refetch(new Map(sent.map((e) => [e.id, 'note'])), signal)
  const d = await db()
  const now = await Promise.all(sent.map((e) => d.get('outbox', e.id)))
  return now.some((e, j) => !e || e.base?._rev !== sent[j].base?._rev)
}

async function send(ids: string[], signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted()
  const all = await prepare(ids)
  for (const {e} of all.filter((p) => p.held)) await fail(e, HELD, true)
  const plan = all.filter((p) => !p.held)
  const unsure = plan.filter(({e, m}) => !m && e.delete && e.sent?.length)
  if (unsure.length) await refetch(new Map(unsure.map(({e}) => [e.id, 'note'])), signal)
  for (const {e} of plan.filter((p) => !p.m && !unsure.includes(p))) await ack(e, e.delete ? null : e.base)
  const out = plan.filter((p) => p.m)
  if (!out.length) return plan.length > 0
  const res = await withSyncDeadline(signal, (signal) => pushMutations({data: {mutations: out.map((p) => p.m)}, signal}))
  if (res.status === 200) {
    const invalid = () => new Error('Barkpark returned an invalid mutation reply')
    if (!Array.isArray(res.docs) || res.docs.length !== out.length) throw invalid()
    const accepted = out.map(({e, m}, j) => {
      const doc = res.docs[j]
      if (e.delete && doc === null) return null
      if (e.delete || doc?._type !== 'note' || typeof doc._rev !== 'string' || !doc._rev || typeof doc._id !== 'string' || bare(doc._id) !== e.id) throw invalid()
      const read = readServerDoc(doc) as NoteDoc
      if (malformedIn(read).some((f) => sentFields(m!).includes(f))) throw invalid()
      return read
    })
    for (const [j, {e}] of out.entries()) await ack(e, accepted[j])
    return true
  }
  if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Error(`Barkpark ${res.status} on sync write`)
  if (STALE.has(res.status) && (await healed(out.map((p) => p.e), signal))) return true
  if (out.length > 1) {
    const half = Math.ceil(out.length / 2)
    const first = await send(out.slice(0, half).map((p) => p.e.id), signal)
    const second = await send(out.slice(half).map((p) => p.e.id), signal)
    return first || second
  }
  await fail(out[0].e, `${res.status} ${res.error ?? ''}`.trim(), res.refused)
  return false
}

const due = (e: Entry) => !e.failed || e.failed.retryAt <= Date.now()

export async function push(signal?: AbortSignal): Promise<number | undefined> {
  const d = await db()
  for (let round = 0; round < ROUNDS; round++) {
    const ids = (await d.getAll('outbox')).filter(due).map((e) => e.id)
    let moved = false
    for (let i = 0; i < ids.length; i += BATCH) moved = (await send(ids.slice(i, i + BATCH), signal)) || moved
    if (!moved) break
  }
  const now = Date.now()
  let wake = Infinity
  for (const e of await d.getAll('outbox')) wake = Math.min(wake, e.failed?.retryAt ?? now)
  return wake === Infinity ? undefined : Math.max(0, wake - now)
}
