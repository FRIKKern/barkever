import {outboxHolds} from '../replica/db'
import {jotted} from '../replica/journal'
import {keptReplica} from './owner'

export async function unsavedHere(): Promise<boolean> {
  const replica = keptReplica()
  if (!replica) return false
  return jotted(replica).length > 0 || outboxHolds(replica)
}
