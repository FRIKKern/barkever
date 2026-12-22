import {replicaOwes} from '../replica/db'
import {jotted} from '../replica/journal'
import {keptReplica} from './owner'

export const LIMIT_MS = 3000

async function look(signal: AbortSignal): Promise<boolean> {
  const replica = keptReplica()
  if (!replica) return false
  return jotted(replica).length > 0 || replicaOwes(replica, signal)
}

// null: this device could not be read, or not in time, so nothing is known.
export async function unsavedHere(): Promise<boolean | null> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), LIMIT_MS)
  const late = new Promise<null>((done) => limit.signal.addEventListener('abort', () => done(null), {once: true}))
  try {
    return await Promise.race([look(limit.signal), late])
  } catch (e) {
    console.warn('unsaved changes: this device could not be read', e)
    return null
  } finally {
    clearTimeout(timer)
  }
}
