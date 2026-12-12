import {useSyncExternalStore} from 'react'
import {forgetDevice} from '../replica/local'
import {unsyncedNow} from '../lib/saver'
import {forgetOwner} from '../lib/owner'
import {Icon} from './icons'
import {SAID, busy, leaver, postSignOut, type Leaver} from './sign-out'

const FORGET_LIMIT_MS = 5000

const leaving = leaver({
  count: unsyncedNow,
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
