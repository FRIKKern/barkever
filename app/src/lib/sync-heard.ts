import type {Reach} from './online.ts'

export type Sync = {reach: Reach; localCopy: boolean; pending: number | null}

// The flap threshold. A connection state is said only once it has held this long, so an
// offline (or can't-reach) spell shorter than this is a flap and is never said, neither going
// away nor coming back. A Wi-Fi roam, a captive-portal probe or a DevTools Offline toggle
// comes back within about 1 s; 1.5 s leaves room for that, while a real drop is still said
// well inside 2 s.
export const SETTLE_MS = 1500
// One check request may take up to 15 s before its deadline (sync/deadline.ts), and the
// engine waits 2 s before the next try. 20 s after "Checking" is said, a check that was
// only slow has had time to finish, so still holding the local copy means it failed.
export const STALL_MS = 20_000

export const HEARD = {
  offline: 'Offline. Changes stay on this device until you reconnect.',
  unreachable: 'Can’t reach Barkpark. Changes stay on this device until it answers.',
  refused: 'This account doesn’t have access to these notes in Barkpark. Changes stay on this device.',
  checking: 'Back online. Checking this device’s notes with Barkpark.',
  localCopy: 'Showing the notes on this device. Checking them with Barkpark.',
  back: 'Back online.',
  checked: 'Checked with Barkpark.',
  allSent: 'All changes from this device reached Barkpark.',
  stalled: 'Still can’t confirm this device’s notes with Barkpark. Changes stay on this device.',
}

const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`)

export function sendWords(lead: string, pending: number | null): {say: string; armed: boolean} {
  if (pending === null) return {say: lead, armed: false}
  return pending ? {say: `${lead} Sending ${changes(pending)}.`, armed: true} : {say: `${lead} Nothing left to send.`, armed: false}
}

export function heard(was: Sync, now: Sync, armed: boolean): {say?: string; armed: boolean} {
  if (now.reach !== 'online') return {say: was.reach === now.reach ? undefined : HEARD[now.reach], armed: false}
  if (now.localCopy) return {say: was.reach !== 'online' ? HEARD.checking : was.localCopy ? undefined : HEARD.localCopy, armed: false}
  if (was.reach !== 'online') return sendWords(HEARD.back, now.pending)
  if (was.localCopy) return sendWords(HEARD.checked, now.pending)
  if (armed && now.pending === 0) return {say: HEARD.allSent, armed: false}
  return {armed}
}

const checking = (s: Sync) => s.reach === 'online' && s.localCopy

export type Carry = {settled: Sync; armed: boolean; stalled: boolean; dipped: boolean; quiet: boolean; cold?: boolean}
export type TellerOptions = {wait?: number; stall?: number; from?: Carry}

export function syncTeller(first: Sync, say: (text: string) => void, {wait = SETTLE_MS, stall = STALL_MS, from}: TellerOptions = {}) {
  let settled = from?.settled ?? first
  let latest = settled
  let armed = from?.armed ?? false
  let stalled = from?.stalled ?? false
  let dipped = from?.dipped ?? false
  let quiet = from?.quiet ?? false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stallTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  // A cold start already offline (or unable to reach Barkpark) has nothing that said it yet: the save label leaves
  // those two states to this line. So a first teller says its first state once it has held for `wait`, like any drop.
  // A teller that carries on from another inherits whether that is still owed, so a remount neither drops nor repeats it.
  let cold = from ? !!from.cold : first.reach !== 'online'
  const stillChecking = () => {
    stallTimer = undefined
    if (!checking(latest)) return
    stalled = true
    say(HEARD.stalled)
  }
  const watchCheck = () => {
    if (!checking(settled)) {
      clearTimeout(stallTimer)
      stallTimer = undefined
      stalled = false
    } else if (!stalled && !stallTimer) stallTimer = setTimeout(stillChecking, stall)
  }
  const settle = () => {
    timer = undefined
    const was = settled
    const now = latest
    const flap = dipped && was.reach === 'online' && now.reach === 'online'
    dipped = false
    let next: {say?: string; armed: boolean}
    if (flap && now.localCopy && !was.localCopy) {
      quiet = true
      next = {armed}
    } else if (quiet && was.localCopy && now.reach === 'online' && !now.localCopy && !stalled) {
      quiet = false
      next = armed && now.pending === 0 ? {say: HEARD.allSent, armed: false} : {armed}
    } else next = heard(was, now, armed)
    if (cold && !next.say && now.reach !== 'online' && now.reach === was.reach) next = {say: HEARD[now.reach], armed: next.armed}
    cold = false
    if (!checking(now)) quiet = false
    settled = now
    armed = next.armed
    if (next.say) say(next.say)
    watchCheck()
  }
  const teller = {
    see(now: Sync) {
      if (stopped) return
      const moved = now.reach !== latest.reach || now.localCopy !== latest.localCopy
      if (!moved && now.pending === latest.pending) return
      latest = now
      if (now.reach !== 'online') dipped = true
      if (moved) clearTimeout(timer)
      if (moved || !timer) timer = setTimeout(settle, wait)
    },
    stop(): Carry {
      stopped = true
      clearTimeout(timer)
      clearTimeout(stallTimer)
      timer = stallTimer = undefined
      return {settled, armed, stalled, dipped, quiet, cold}
    },
  }
  watchCheck()
  teller.see(first)
  if (cold && !timer) timer = setTimeout(settle, wait)
  return teller
}
