import {useEffect, useRef, useState} from 'react'
import {useLocalCopy} from '../lib/local-copy'
import {useReach} from '../lib/online'
import {useUnsynced} from '../lib/saver'
import {syncTeller, type Sync} from '../lib/sync-heard'

export function SyncHeard({wait}: {wait?: number}) {
  const reach = useReach()
  const localCopy = useLocalCopy() && reach === 'online'
  const pending = useUnsynced()
  const now: Sync = {reach, localCopy, pending}
  const [said, setSaid] = useState('')
  const teller = useRef<ReturnType<typeof syncTeller>>(null)
  useEffect(() => {
    const t = syncTeller(now, setSaid, wait)
    teller.current = t
    return () => {
      t.stop()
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
