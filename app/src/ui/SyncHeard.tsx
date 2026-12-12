import {useEffect, useRef, useState} from 'react'
import {useLocalCopy} from '../lib/local-copy'
import {useReach} from '../lib/online'
import {useUnsynced} from '../lib/saver'
import {syncTeller, type Carry, type Sync} from '../lib/sync-heard'

// Opening or closing the map remounts this region. The next one picks up where this one stopped,
// so a change still settling is said, and a stalled check already said is not said again.
// (A check still being timed starts its wait over, so the stall line comes late, never twice.)
let handed: Carry | undefined

export function SyncHeard({wait, stall}: {wait?: number; stall?: number}) {
  const reach = useReach()
  const localCopy = useLocalCopy() && reach === 'online'
  const pending = useUnsynced()
  const now: Sync = {reach, localCopy, pending}
  const [said, setSaid] = useState('')
  const teller = useRef<ReturnType<typeof syncTeller>>(null)
  useEffect(() => {
    const t = syncTeller(now, setSaid, {wait, stall, from: handed})
    teller.current = t
    return () => {
      handed = t.stop()
      if (teller.current === t) teller.current = null
    }
  }, [])
  useEffect(() => teller.current?.see(now), [reach, localCopy, pending])
  return (
    <div className="heard" role="status" data-testid="sync-heard">
      {said}
    </div>
  )
}
