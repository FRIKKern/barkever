import {useEffect} from 'react'
import {queryOptions, useQueryClient, useSuspenseQuery} from '@tanstack/react-query'
import {db} from '../replica/db'

// A new device draws from IndexedDB before the first pull. Until this device has caught
// up with Barkpark once, an empty list says nothing about the account.
export const SYNCED = 'synced'

export async function hasSynced(): Promise<boolean> {
  const d = await db()
  const [cursor, synced] = await Promise.all([d.get('meta', 'cursor'), d.get('meta', SYNCED)])
  return (cursor !== undefined && cursor !== null) || synced === true
}

export const firstSyncQuery = queryOptions({queryKey: ['first-sync'], staleTime: Infinity, networkMode: 'always', queryFn: hasSynced})

const CHANNEL = 'barkever-first-sync'
const here = new Set<() => void>()

export async function markSynced(): Promise<void> {
  const d = await db()
  if ((await d.get('meta', SYNCED)) !== true) await d.put('meta', true, SYNCED)
  here.forEach((l) => l())
  if (typeof BroadcastChannel === 'undefined') return
  const tabs = new BroadcastChannel(CHANNEL)
  tabs.postMessage(true)
  tabs.close()
}

export function useFirstSync(): boolean {
  const qc = useQueryClient()
  const {data: settled} = useSuspenseQuery(firstSyncQuery)
  useEffect(() => {
    if (settled) return
    const done = () => qc.setQueryData(firstSyncQuery.queryKey, true)
    const tabs = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(CHANNEL)
    if (tabs) tabs.onmessage = done
    here.add(done)
    void hasSynced().then((ok) => ok && done(), () => {})
    return () => {
      here.delete(done)
      tabs?.close()
    }
  }, [qc, settled])
  return settled
}
