import {useSyncExternalStore} from 'react'
import {forgetDevice} from '../replica/local'
import {unsyncedNow} from '../lib/saver'
import {forgetOwner} from '../lib/owner'
import {Icon} from './icons'
import {SAID, leaver, type Leaver} from './sign-out'

const FORGET_LIMIT_MS = 5000
// The server deletes the cookie first and answers within UPSTREAM_WAIT_MS (3 s, server/session.ts)
// even when Barkpark hangs, so 10 s leaves 7 s for the network before this gives up.
const POST_LIMIT_MS = 10_000

const leaving = leaver({
  count: unsyncedNow,
  ask: (question) => confirm(question),
  forget: () => Promise.race([Promise.allSettled([forgetDevice(), forgetOwner()]), new Promise((done) => setTimeout(done, FORGET_LIMIT_MS))]),
  post: () => fetch('/sign-out', {method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(POST_LIMIT_MS)}).then((res) => res.type === 'opaqueredirect' || res.ok),
  go: () => location.replace('/sign-in'),
})

export function SignOut({flow = leaving}: {flow?: Leaver}) {
  const step = useSyncExternalStore(flow.subscribe, flow.step, flow.step)
  const busy = step === 'checking' || step === 'leaving'
  return (
    <form className="sign-out" method="post" action="/sign-out" onSubmit={(e) => (e.preventDefault(), void flow.press())}>
      <button className="icon-btn" title="Sign out" aria-label="Sign out" aria-disabled={busy || undefined} data-testid="sign-out">
        <Icon name="out" />
      </button>
      <span className="sign-out-said" role="status" data-testid="sign-out-said">
        {SAID[step]}
      </span>
    </form>
  )
}
