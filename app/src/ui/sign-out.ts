export type Step = 'idle' | 'checking' | 'leaving' | 'stayed' | 'unsure'

export const SAID: Record<Step, string> = {
  idle: '',
  checking: 'Checking for changes that haven’t synced…',
  leaving: 'Signing out…',
  stayed: 'Still signed in. Nothing was removed.',
  unsure: 'Couldn’t reach Barkever to finish signing out, so you may still be signed in. Press Sign out to try again.',
}

export const lossWarning = (pending: number | null) =>
  pending === null
    ? 'Can’t check whether every change has reached Barkpark. Sign out and risk losing them?'
    : `${pending} ${pending === 1 ? 'change has' : 'changes have'} not reached Barkpark yet. Sign out and lose ${pending === 1 ? 'it' : 'them'}?`

export const QUIET_AFTER_MS = 6000

type Later = (run: () => void, ms: number) => () => void

const timer: Later = (run, ms) => {
  const id = setTimeout(run, ms)
  return () => clearTimeout(id)
}

export type Leaving = {
  count: () => Promise<number | null>
  ask: (question: string) => boolean
  forget: () => Promise<unknown>
  post: () => Promise<boolean>
  go: () => void
  later?: Later
}

export type Leaver = ReturnType<typeof leaver>

export function leaver({count, ask, forget, post, go, later = timer}: Leaving) {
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
    if (step === 'checking' || step === 'leaving') return
    set('checking')
    const pending = await count().catch(() => null)
    const covered = pending === 0 || (pending !== null && agreed !== null && pending <= agreed)
    if (!covered) {
      if (!ask(lossWarning(pending))) return set('stayed')
      agreed = pending
    }
    set('leaving')
    await forget()
    if (await post().catch(() => false)) return go()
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
