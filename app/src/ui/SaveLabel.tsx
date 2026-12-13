import type {SaveStatus} from '../lib/saver'

export const SAVE_WORDS: Record<SaveStatus, string> = {saved: 'Saved', saving: 'Saving…', offline: 'Offline · saved on this device', unreachable: 'Saved on this device', unchecked: 'Can’t check saves on this device', unsaved: 'Couldn’t save on this device'}

export function SaveLabel({status, testid}: {status: SaveStatus; testid?: string}) {
  return (
    <span className={`saved ${status}`} role="status" aria-live="polite" data-testid={testid}>
      {SAVE_WORDS[status]}
    </span>
  )
}
