import {queryOptions, type QueryClient} from '@tanstack/react-query'
import {createServerFn} from '@tanstack/react-start'
import {pushRecent, readPrefs, setShortcut, type Starred} from '../server/prefs'
import {movedOrStale, type Moved} from '../server/session'
import {forThisAccount} from '../sync/check'
import {db, replicaKey, stored, type Entry, type LocalNote} from '../replica/db'
import {holds} from '../replica/malformed'
import {onChange} from '../replica/bus'
import {replayJournal} from '../replica/local'
import {STARS} from '../replica/stars'
import {toNote, toNotebook} from './note-docs'
import {split, withFresh, type Shelved} from './trash'
import type {Note, Prefs} from './model'

// Every preference call names the replica the tab opened, and the server answers it only for the
// account of the cookie it came with: a tab still open for one account never caches another
// account's recents and stars, nor sends its own to them.
const fetchPrefs = createServerFn({method: 'GET'})
  .validator((d: {replica: string}) => d)
  .handler(async ({data}): Promise<Prefs | Moved> => (await movedOrStale(data?.replica)) ?? readPrefs())

const pushRecentFn = createServerFn({method: 'POST'})
  .validator((d: {id: string; replica: string}) => d)
  .handler(async ({data}): Promise<string[] | Moved> => (await movedOrStale(data?.replica)) ?? pushRecent(data.id))
const starFn = createServerFn({method: 'POST'})
  .validator((d: {id: string; on: boolean; replica: string}) => {
    if (typeof d?.id !== 'string' || !d.id || typeof d.on !== 'boolean') throw new Error('a star is {id: string, on: boolean}')
    return {id: d.id, on: d.on, replica: d.replica}
  })
  .handler(async ({data}): Promise<Starred | Moved> => (await movedOrStale(data?.replica)) ?? setShortcut(data.id, data.on))

const local = {staleTime: Infinity, networkMode: 'always'} as const
const keepLocal = () => undefined
const otherTab = new Map<string, number>()
export const drawnGen = (id: string, gen: number) => gen + (otherTab.get(id) ?? 0)
const asNote = (d: LocalNote, e?: Entry): Note => ({...toNote(d), gen: drawnGen(d._id, d._gen ?? 0), ...(holds(stored(d), e) && {held: true as const})})

async function readLibrary(): Promise<Shelved> {
  await replayJournal()
  const d = await db()
  const [notes, notebooks, outbox] = await Promise.all([d.getAll('notes'), d.getAll('notebooks'), d.getAll('outbox')])
  const queued = new Map(outbox.map((e) => [e.id, e]))
  return {...split(notes.map((n) => asNote(n, queued.get(n._id)))), notebooks: notebooks.map(toNotebook)}
}

export const libraryQuery = queryOptions({...local, queryKey: ['library'], queryFn: readLibrary})
export const stuckQuery = queryOptions({...local, queryKey: ['stuck'], queryFn: async () => (await (await db()).getAll('outbox')).flatMap((e) => (e.failed ? [{id: e.id, why: e.failed.why}] : []))})

type Stars = Record<string, boolean>
const STARS_ACKED = 'stars-acked'

const withStars = (list: string[], stars: Stars) => [...list.filter((x) => stars[x] !== false), ...Object.keys(stars).filter((x) => stars[x] && !list.includes(x))]
const pendingStars = async () => ((await (await db()).get('meta', STARS)) as Stars | undefined) ?? {}

async function editStars(edit: (s: Stars) => void, shortcuts?: string[]) {
  const tx = (await db()).transaction('meta', 'readwrite')
  const stars = {...((await tx.store.get(STARS)) as Stars | undefined)}
  edit(stars)
  if (shortcuts) {
    const cached = (await tx.store.get('prefs')) as Prefs | undefined
    await tx.store.put({recents: cached?.recents ?? [], shortcuts}, 'prefs')
    await tx.store.put((((await tx.store.get(STARS_ACKED)) as number | undefined) ?? 0) + 1, STARS_ACKED)
  }
  await tx.store.put(stars, STARS)
  await tx.done
}

const STAR_RETRY_MS = 2000
const STAR_RETRY_MAX_MS = 5 * 60_000
const lockedStars = <T>(run: () => Promise<T>): Promise<T> => navigator.locks.request(`${replicaKey()}-stars`, run)
let retries = 0
let retry: ReturnType<typeof setTimeout> | undefined

type DroppedStar = {id: string; on: boolean}
export const droppedStarsQuery = queryOptions({...local, queryKey: ['stars-dropped'], queryFn: (): DroppedStar[] => []})

async function sendAll(): Promise<{shortcuts?: string[]; failed: boolean; dropped: DroppedStar[]}> {
  let shortcuts: string[] | undefined
  let failed = false
  const dropped: DroppedStar[] = []
  const tried = new Set<string>()
  for (;;) {
    const stars = await pendingStars()
    const id = Object.keys(stars).find((x) => !tried.has(x))
    if (!id) break
    tried.add(id)
    const on = stars[id]
    let reply: Starred | Moved
    try {
      reply = await starFn({data: {id, on, replica: replicaKey()}})
    } catch (e) {
      failed = true
      console.warn(`stars: ${id} did not reach Barkpark; kept to retry`, e)
      continue
    }
    // Another account signed in: close this tab and keep every queued star for this account.
    const answer = forThisAccount(reply)
    try {
      await editStars((s) => s[id] === on && delete s[id], answer.shortcuts)
      shortcuts = answer.shortcuts
      if (answer.refused) {
        dropped.push({id, on})
        console.warn(`stars: Barkpark refused ${on ? 'starring' : 'unstarring'} ${id} (${answer.refused}); dropped`)
      }
    } catch (e) {
      failed = true
      console.warn(`stars: ${id} was not cached; kept to retry`, e)
    }
  }
  return {shortcuts, failed, dropped}
}

const setDropped = (qc: QueryClient, edit: (d: DroppedStar[]) => DroppedStar[]) => qc.setQueryData<DroppedStar[]>(droppedStarsQuery.queryKey, (d) => edit(d ?? []))
export const dismissDropped = (qc: QueryClient, id: string) => setDropped(qc, (d) => d.filter((x) => x.id !== id))
const showDropped = (qc: QueryClient, dropped: DroppedStar[]) => setDropped(qc, (d) => [...d.filter((x) => !dropped.some((y) => y.id === x.id)), ...dropped])
let otherTabs: BroadcastChannel | undefined

async function sendStars(qc: QueryClient) {
  clearTimeout(retry)
  await db()
  const {failed, dropped} = await lockedStars(async () => {
    const result = await sendAll()
    if (result.shortcuts) setPrefs(qc, {shortcuts: withStars(result.shortcuts, await pendingStars())})
    return result
  })
  if (dropped.length) {
    showDropped(qc, dropped)
    otherTabs?.postMessage(dropped)
  }
  retries = failed ? retries + 1 : 0
  if (failed) retry = setTimeout(() => void sendStars(qc).catch(keepLocal), Math.min(STAR_RETRY_MS * 2 ** (retries - 1), STAR_RETRY_MAX_MS))
}

async function loadPrefs(): Promise<Prefs> {
  const d = await db()
  const ackedBefore = await d.get('meta', STARS_ACKED)
  const read = await fetchPrefs({data: {replica: replicaKey()}}).then(forThisAccount).catch(keepLocal)
  const tx = d.transaction('meta', 'readwrite')
  const cached = (await tx.store.get('prefs')) as Prefs | undefined
  const ackedDuringRead = (await tx.store.get(STARS_ACKED)) !== ackedBefore
  const prefs = read ? {...read, shortcuts: ackedDuringRead && cached ? cached.shortcuts : read.shortcuts} : (cached ?? {shortcuts: [], recents: []})
  if (read) await tx.store.put(prefs, 'prefs')
  const stars = ((await tx.store.get(STARS)) as Stars | undefined) ?? {}
  await tx.done
  return {...prefs, shortcuts: withStars(prefs.shortcuts, stars)}
}

export const prefsQuery = queryOptions({queryKey: ['prefs'], staleTime: 30_000, networkMode: 'always', queryFn: loadPrefs})

export async function refresh(qc: QueryClient, ids: string[]) {
  const d = await db()
  const [docs, queued, notebooks] = await Promise.all([Promise.all(ids.map((id) => d.get('notes', id))), Promise.all(ids.map((id) => d.get('outbox', id))), d.getAll('notebooks')])
  const fresh = docs.flatMap((x, i) => (x ? [asNote(x, queued[i])] : []))
  qc.setQueryData<Shelved>(libraryQuery.queryKey, (lib) => lib && {...withFresh(lib, fresh, ids), notebooks: notebooks.map(toNotebook)})
  void qc.invalidateQueries({queryKey: stuckQuery.queryKey})
}

export const followReplica = (qc: QueryClient) =>
  onChange(({kind, ids, tab}) => {
    if (tab && kind === 'local') for (const id of ids) otherTab.set(id, (otherTab.get(id) ?? 0) + 1)
    void refresh(qc, ids)
  })

const setPrefs = (qc: QueryClient, patch: Partial<Prefs>) => qc.setQueryData<Prefs>(prefsQuery.queryKey, (p) => p && {...p, ...patch})

let recentWrites = Promise.resolve()

export function rememberRecent(qc: QueryClient, id: string) {
  const p = qc.getQueryData<Prefs>(prefsQuery.queryKey)
  if (p?.recents[0] === id) return
  if (p) setPrefs(qc, {recents: [id, ...p.recents.filter((x) => x !== id)]})
  const queued = recentWrites.then(async () => {
    if (!navigator.onLine) return
    const recents = forThisAccount(await pushRecentFn({data: {id, replica: replicaKey()}}))
    if (recentWrites === queued) setPrefs(qc, {recents})
  }).catch(keepLocal)
  recentWrites = queued
}

export function star(qc: QueryClient, id: string, on: boolean) {
  const p = qc.getQueryData<Prefs>(prefsQuery.queryKey)
  if (p) setPrefs(qc, {shortcuts: withStars(p.shortcuts, {[id]: on})})
  dismissDropped(qc, id)
  void editStars((s) => (s[id] = on))
    .then(() => sendStars(qc))
    .catch(keepLocal)
}

export function sendStarsWhenOnline(qc: QueryClient) {
  const send = () => void sendStars(qc).catch(keepLocal)
  send()
  addEventListener('online', send)
  const tabs = new BroadcastChannel('barkever-stars')
  tabs.onmessage = (e: MessageEvent<DroppedStar[]>) => {
    showDropped(qc, e.data)
    void qc.invalidateQueries({queryKey: prefsQuery.queryKey})
  }
  otherTabs = tabs
  return () => {
    removeEventListener('online', send)
    tabs.close()
    if (otherTabs === tabs) otherTabs = undefined
  }
}
