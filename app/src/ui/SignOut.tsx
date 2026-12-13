import {useSyncExternalStore} from 'react'
import {forgetDevice} from '../replica/local'
import {replicaListed} from '../replica/db'
import {heldNow, unsyncedNow} from '../lib/saver'
import {forgetOwner, ownerKept} from '../lib/owner'
import {Icon} from './icons'
import {SAID, busy, leaver, postSignOut, type Leaver} from './sign-out'

const FORGET_LIMIT_MS = 5000

// Read at each press. Gone only when the owner entry, the held edits and the replica database are
// all seen gone; a database listing that is slow, missing or failing counts as not gone.
export async function wipedNow() {
  if (ownerKept() || heldNow() > 0) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listed = await Promise.race([replicaListed(), new Promise<null>((done) => (timer = setTimeout(() => done(null), FORGET_LIMIT_MS)))]).finally(() => clearTimeout(timer))
  return listed === false
}

const leaving = leaver({
  count: unsyncedNow,
  wiped: wipedNow,
  ask: (question) => confirm(question),
  forget: () => Promise.race([Promise.allSettled([forgetDevice(), forgetOwner()]), new Promise((done) => setTimeout(done, FORGET_LIMIT_MS))]),
  post: () => postSignOut(),
  go: () => location.replace('/sign-in'),
})

export function SignOut({flow = leaving}: {flow?: Leaver}) {
  const step = useSyncExternalStore(flow.subscribe, flow.step, flow.step)
  return (
    <form className="sign-out" method="post" action="/sign-out" onSubmit={(e) => (e.preventDefault(), void flow.press())}>
      <button className="icon-btn" title="Sign out" aria-label="Sign out" aria-disabled={busy(step) || undefined} data-testid="sign-out">
        <Icon name="out" />
      </button>
      <span className="sign-out-said" role="status" data-testid="sign-out-said">
        {SAID[step]}
      </span>
    </form>
  )
}
