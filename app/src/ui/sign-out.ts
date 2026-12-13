export type Step = 'idle' | 'checking' | 'leaving' | 'slow' | 'stayed' | 'unsure'

export const SAID: Record<Step, string> = {
  idle: '',
  checking: 'Checking for changes that haven’t synced…',
  leaving: 'Signing out…',
  slow: 'Signing out… Barkpark is slow to answer…',
  stayed: 'Still signed in. Nothing was removed.',
  unsure: 'Couldn’t reach Barkever to finish signing out, so you may still be signed in. Press Sign out to try again.',
}

export const lossWarning = (pending: number | null) =>
  pending === null
    ? 'Can’t check whether every change has reached Barkpark. Sign out and risk losing them?'
    : `${pending} ${pending === 1 ? 'change has' : 'changes have'} not reached Barkpark yet. Sign out and lose ${pending === 1 ? 'it' : 'them'}?`

export const QUIET_AFTER_MS = 6000
// After this long without an answer to the sign-out request, the status line adds that Barkpark is slow.
export const SLOW_AFTER_MS = 5000

// How long the browser waits for POST /sign-out. The server answers only after Barkpark has
// ended the session, and its Barkpark call aborts after UPSTREAM_ABORT_MS (10 s,
// server/session.ts), so its worst case is about 10 s. 25 s is that plus a clear margin for
// the network, so a hung Barkpark still ends in the 303 that deletes the cookie here.
export const POST_LIMIT_MS = 25_000

type Send = (url: string, init: RequestInit) => Promise<Pick<Response, 'type' | 'ok'>>

export const postSignOut = (send: Send = fetch) =>
  send('/sign-out', {method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(POST_LIMIT_MS)}).then((res) => res.type === 'opaqueredirect' || res.ok)

export const busy = (step: Step) => step === 'checking' || step === 'leaving' || step === 'slow'

type Later = (run: () => void, ms: number) => () => void

const timer: Later = (run, ms) => {
  const id = setTimeout(run, ms)
  return () => clearTimeout(id)
}

export type Leaving = {
  count: () => Promise<number | null>
  // A fresh look, at the time of the press, at whether this device's copy is already gone: no
  // owner entry, no replica database, and no edits held in memory. true only when all three are
  // seen; any doubt is false.
  wiped: () => Promise<boolean>
  ask: (question: string) => boolean
  forget: () => Promise<unknown>
  post: () => Promise<boolean>
  go: () => void
  later?: Later
}

export type Leaver = ReturnType<typeof leaver>

export function leaver({count, wiped, ask, forget, post, go, later = timer}: Leaving) {
  let step: Step = 'idle'
  // The number of unsynced changes the user last said yes to losing. null: they agreed
  // without a count, which never covers a later press.
  let agreed: number | null = null
  let hush = () => {}
  const listeners = new Set<() => void>()

  const set = (next: Step) => {
    hush()
    hush = next === 'stayed' ? later(() => set('idle'), QUIET_AFTER_MS) : () => {}
    step = next
    listeners.forEach((l) => l())
  }

  async function press() {
    if (busy(step)) return
    set('checking')
    // After a wipe that landed but a sign-out request that didn't, nothing is left here to lose:
    // the retry only sends the request again. Read now, never from an earlier press.
    if (await wiped().catch(() => false)) set('leaving')
    else {
      const pending = await count().catch(() => null)
      const covered = pending === 0 || (pending !== null && agreed !== null && pending <= agreed)
      if (!covered) {
        if (!ask(lossWarning(pending))) return set('stayed')
        agreed = pending
      }
      set('leaving')
      await forget()
    }
    const slow = later(() => void (step === 'leaving' && set('slow')), SLOW_AFTER_MS)
    const done = await post().catch(() => false)
    slow()
    if (done) return go()
    set('unsure')
  }

  return {
    press,
    step: () => step,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
