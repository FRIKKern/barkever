import type {SaveStatus} from '../lib/saver'

export const SAVE_WORDS: Record<SaveStatus, string> = {saved: 'Saved', saving: 'Saving…', offline: 'Offline · saved on this device', unreachable: 'Saved on this device', refused: 'Saved on this device', unchecked: 'Can’t check saves on this device', unsaved: 'Couldn’t save on this device'}

// Going offline, or losing Barkpark, is said once, by SyncHeard ("Offline. Changes stay on this device until you
// reconnect."), after it has held for SETTLE_MS. These words stay on screen and in the accessibility tree, but
// outside the live region, so the change is not said a second time (WCAG 4.1.3). Every other status is said here.
export const TOLD_ELSEWHERE: ReadonlySet<SaveStatus> = new Set(['offline', 'unreachable', 'refused'])

export function SaveLabel({status, testid}: {status: SaveStatus; testid?: string}) {
  const told = TOLD_ELSEWHERE.has(status)
  return (
    <span className={`saved ${status}`} data-testid={testid}>
      <span role="status" aria-live="polite">
        {told ? '' : SAVE_WORDS[status]}
      </span>
      {told && SAVE_WORDS[status]}
    </span>
  )
}
