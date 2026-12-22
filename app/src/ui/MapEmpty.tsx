import type {Reach} from '../lib/online'

type Props = {reach: Reach; canNew: boolean}

export const NOTHING = 'Nothing on the map yet.'
export const DOTS = 'Each note shows here as a dot, grouped by notebook, with a line for each link.'
// Says what this device holds, never what the account holds: on a new device the first sync brings notebooks before
// notes, and offline or unreachable nothing arrives at all, so "no notebooks" here may be untrue for the account.
export const NOWHERE = 'No notebooks on this device yet, so a new note has nowhere to go.'
export const AWAY: Record<Reach, string | null> = {
  online: null,
  offline: 'This device is offline, so notes from Barkpark can’t arrive yet.',
  unreachable: 'Barkpark isn’t answering, so notes from it can’t arrive yet.',
  refused: 'This account doesn’t have access to the notes in Barkpark, so none can arrive.',
}
export const WHY = 'map-none-why'

// The body of an empty map. NotesMap shows it in place of the dots and keeps its own bar (Notes, New note) mounted,
// so a control you are on stays put when the first note arrives.
export function MapEmpty({reach, canNew}: Props) {
  const away = AWAY[reach]
  return (
    <div className="map-none" data-testid="map-empty">
      <p className="map-none-t">{NOTHING}</p>
      <p id={WHY}>{canNew ? DOTS : NOWHERE}</p>
      {away && <p data-testid="map-empty-away">{away}</p>}
    </div>
  )
}
