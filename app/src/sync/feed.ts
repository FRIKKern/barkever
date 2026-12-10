import {notify} from '../replica/bus'
import {db} from '../replica/db'
import {settle, type Decide} from '../replica/settle'
import {bare, type DocType} from '../replica/note'
import {readServerRow} from './document-fields'
import {keeper, type Kept} from './cursor'
import type {Frame} from './stream'

const SAVE_MS = 300
const TYPES = new Set<string>(['note', 'notebook'])

type Feed = {
  since: number | null
  onFrame: (f: Frame) => Promise<void>
  drained: () => Promise<void>
  caughtUp: () => void
  commitRecovery: () => Promise<void>
  close: (options?: {discardPending?: boolean}) => Promise<void>
}

const decideFor = (f: Frame): Decide => {
  const prev = f.previousRev ?? undefined
  if (f.mutation === 'delete') return (known) => (known === undefined ? 'skip' : known === prev ? 'apply' : 'suspect')
  return (known) => (known === f.rev ? 'skip' : known === prev ? 'apply' : 'suspect')
}

export async function openFeed(onSuspect: (type: DocType, id: string) => void, {recover = false} = {}): Promise<Feed> {
  const d = await db()
  const cursor = keeper(
    recover ? {cursor: null, seen: []} : {
      cursor: ((await d.get('meta', 'cursor')) as number | undefined) ?? null,
      seen: ((await d.get('meta', 'seen')) as number[] | undefined) ?? [],
    },
    () => performance.now(),
  )
  let chain = Promise.resolve()
  let saving: ReturnType<typeof setTimeout> | undefined
  let canSave = !recover

  const write = async (kept: Kept) => {
    const tx = d.transaction('meta', 'readwrite')
    await Promise.all([tx.store.put(kept.cursor, 'cursor'), tx.store.put(kept.seen, 'seen'), tx.done])
  }
  const keep = async () => {
    clearTimeout(saving)
    if (!canSave) return
    const kept = cursor.keep()
    if (kept.due !== undefined) saving = setTimeout(checkpoint, kept.due)
    try {
      await write(kept)
    } catch (e) {
      console.warn('sync cursor', e)
    }
  }
  const checkpoint = () => {
    const queued = chain
    void queued.then(() => { if (queued === chain) void keep() }, () => {})
  }
  const save = () => {
    if (!canSave) return
    clearTimeout(saving)
    saving = setTimeout(checkpoint, SAVE_MS)
  }

  let catchingUp = true
  const caught = new Set<string>()

  const apply = async (f: Frame) => {
    if (!cursor.seen(f.eventId) && TYPES.has(f.type)) {
      const type = f.type as DocType
      if (typeof f.documentId !== 'string' || !f.documentId || typeof f.mutation !== 'string' || !f.mutation) {
        throw new Error('Barkpark returned an invalid mutation frame')
      }
      const id = bare(f.documentId)
      const doc = f.result
      if (f.mutation !== 'delete') {
        if (typeof doc?._id !== 'string' || bare(doc._id) !== id || doc._type !== type) {
          throw new Error('Barkpark returned an invalid mutation document')
        }
        if (typeof f.rev !== 'string' || !f.rev.length || f.rev !== doc._rev) {
          throw new Error('Barkpark returned an invalid mutation frame revision')
        }
      }
      const verdict = await settle(type, id, f.mutation === 'delete' ? null : readServerRow(doc).doc, decideFor(f), !catchingUp)
      if (verdict === 'suspect') onSuspect(type, id)
      if (verdict === 'apply' && catchingUp) caught.add(id)
    }
    cursor.saw(f.eventId)
    save()
  }

  const caughtUp = () => {
    catchingUp = false
    if (caught.size) notify({kind: 'remote', ids: [...caught]})
    caught.clear()
  }

  return {
    since: cursor.since,
    onFrame: (f) => chain = chain.then(() => apply(f)),
    drained: () => chain,
    caughtUp,
    commitRecovery: async () => {
      await write({cursor: null, seen: []})
      canSave = true
      save()
    },
    close: (options) => {
      cursor.stop(options)
      caughtUp()
      return chain.then(keep, () => {
        cursor.stop({discardPending: true})
        return keep()
      })
    },
  }
}
