import {replicaOwes} from '../replica/db'
import {journalHolds} from '../replica/journal'
import {keptReplica} from './owner'

export const LIMIT_MS = 3000

async function look(signal: AbortSignal): Promise<boolean> {
  const replica = keptReplica()
  if (!replica) return false
  let unreadable: unknown
  try {
    if (journalHolds(replica)) return true
  } catch (e) {
    unreadable = e
  }
  if (await replicaOwes(replica, signal)) return true
  if (unreadable) throw unreadable
  return false
}

// null: this device could not be read, or not in time, so nothing is known.
export async function unsavedHere(): Promise<boolean | null> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), LIMIT_MS)
  const late = new Promise<null>((done) => limit.signal.addEventListener(
    'abort',
    () => {
      console.warn(`unsaved changes: this device did not answer within ${LIMIT_MS} ms`)
      done(null)
    },
    {once: true},
  ))
  try {
    return await Promise.race([look(limit.signal), late])
  } catch (e) {
    console.warn('unsaved changes: this device could not be read', e)
    return null
  } finally {
    clearTimeout(timer)
  }
}
