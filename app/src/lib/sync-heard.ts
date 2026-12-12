import type {Reach} from './online.ts'

export type Sync = {reach: Reach; localCopy: boolean; pending: number | null}

export const SETTLE_MS = 1500

export const HEARD = {
  offline: 'Offline. Changes stay on this device until you reconnect.',
  unreachable: 'Can’t reach Barkpark. Changes stay on this device until it answers.',
  checking: 'Back online. Checking this device’s notes with Barkpark.',
  localCopy: 'Showing the notes on this device. Checking them with Barkpark.',
  back: 'Back online.',
  checked: 'Checked with Barkpark.',
  allSent: 'All changes from this device reached Barkpark.',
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

export function syncTeller(first: Sync, say: (text: string) => void, wait = SETTLE_MS) {
  let settled = first
  let latest = first
  let armed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const settle = () => {
    timer = undefined
    const next = heard(settled, latest, armed)
    settled = latest
    armed = next.armed
    if (next.say) say(next.say)
  }
  return {
    see(now: Sync) {
      if (stopped) return
      const moved = now.reach !== latest.reach || now.localCopy !== latest.localCopy
      if (!moved && now.pending === latest.pending) return
      latest = now
      if (moved) clearTimeout(timer)
      if (moved || !timer) timer = setTimeout(settle, wait)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      timer = undefined
    },
  }
}
