import {useEffect, useRef} from 'react'
import type {Reach} from '../lib/online'
import {Icon} from './icons'

type Props = {reach: Reach; onNew: (() => void) | null; onLeave: () => void}

export const NOTHING = 'Nothing on the map yet.'
export const DOTS = 'Each note shows here as a dot, grouped by notebook, with a line for each link.'
export const NOWHERE = 'No notebooks yet, so there is nowhere to put a new note.'
export const AWAY: Record<Reach, string | null> = {
  online: null,
  offline: 'This device is offline, so notes from Barkpark can’t arrive yet.',
  unreachable: 'Barkpark isn’t answering, so notes from it can’t arrive yet.',
}

const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
const nowhere = () => !document.activeElement || document.activeElement === document.body

export function MapEmpty({reach, onNew, onLeave}: Props) {
  const first = useRef<HTMLButtonElement>(null)
  const leave = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (nowhere()) (first.current ?? leave.current)?.focus()
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault()
      onLeave()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [onLeave])
  const away = AWAY[reach]
  return (
    <section className="map" aria-label="Map" data-testid="map">
      <div className="bar map-bar">
        <button ref={leave} className="btn" onClick={onLeave} aria-keyshortcuts="Escape" data-testid="map-leave">
          <Icon name="back" />
          Notes <kbd aria-hidden>Esc</kbd>
        </button>
        <b>Map</b>
      </div>
      <div className="map-none" data-testid="map-empty">
        <p className="map-none-t">{NOTHING}</p>
        <p id="map-none-why">{onNew ? DOTS : NOWHERE}</p>
        {away && <p data-testid="map-empty-away">{away}</p>}
        {onNew && (
          <button ref={first} className="btn primary" onClick={onNew} aria-keyshortcuts="N" aria-describedby="map-none-why" data-testid="map-new">
            <Icon name="plus" />
            New note
            <kbd aria-hidden>N</kbd>
          </button>
        )}
      </div>
    </section>
  )
}
