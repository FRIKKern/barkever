import {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {flushSync} from 'react-dom'
import {useQueryClient} from '@tanstack/react-query'
import {star} from '../lib/library'
import type {Note} from '../lib/model'
import {recorded} from '../lib/saver'
import type {Search} from '../lib/scope'
import {trashNote} from '../replica/local'
import {Icon} from './icons'
import {exportNote} from './markdown-files'
import type {World} from './world'

export const RAIL_ID = 'connections'
export const UNSURE_TRASH = 'Couldn’t confirm it moved to Trash. Try again.'

const WIDE = '(min-width: 1181px)'

type Move = (id: string) => Promise<boolean | undefined>

const toTrash: Move = (id) => recorded(id, trashNote(id).then(() => true))

const onWidth = (change: () => void) => {
  const q = matchMedia(WIDE)
  q.addEventListener('change', change)
  return () => q.removeEventListener('change', change)
}

const useWide = () => useSyncExternalStore(onWidth, () => matchMedia(WIDE).matches, () => true)

export const railShown = (rail: boolean | null, wide: boolean) => rail ?? wide

export function hideRail(toggle: () => void) {
  flushSync(toggle)
  document.querySelector<HTMLElement>(`[aria-controls="${RAIL_ID}"]`)?.focus()
}

export function useMoveToTrash(id: string, s: Search, onMoved: (id: string) => void, close: (s: Search) => void, move: Move = toTrash) {
  const latest = useRef(s)
  latest.current = s
  const here = useRef(false)
  const busy = useRef(false)
  const [unsure, setUnsure] = useState(false)

  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  const run = () => {
    if (busy.current) return
    busy.current = true
    setUnsure(false)
    void move(id).then((done) => {
      busy.current = false
      if (done) onMoved(id)
      if (!here.current) return
      if (done) close(latest.current)
      else setUnsure(true)
    })
  }
  return {run, unsure}
}

type Props = {w: World; s: Search; note: Note; rail: boolean | null; locked: boolean; onRail: () => void; onTrashed: (id: string) => void; close: (s: Search) => void; move?: Move}

export function NoteTools({w, s, note, rail, locked, onRail, onTrashed, close, move}: Props) {
  const qc = useQueryClient()
  const starred = w.prefs.shortcuts.includes(note.id)
  const open = railShown(rail, useWide())
  const trash = useMoveToTrash(note.id, s, onTrashed, close, move)
  return (
    <>
      <span className={trash.unsure ? 'saved failed' : 'heard'} role="status" data-testid="trash-unsure">
        {trash.unsure ? UNSURE_TRASH : ''}
      </span>
      <button className="icon-btn" onClick={() => star(qc, note.id, !starred)} aria-pressed={starred} aria-label="In Shortcuts" title={starred ? 'Remove from Shortcuts' : 'Add to Shortcuts'} data-testid="star">
        <Icon name="star" />
      </button>
      <button className="icon-btn" onClick={onRail} aria-expanded={open} aria-controls={RAIL_ID} aria-label="Connections" title={open ? 'Hide connections' : 'Show connections'} data-testid="rail-toggle">
        <Icon name="rail" />
      </button>
      <button className="icon-btn" onClick={() => exportNote(note, w)} title="Export as Markdown" aria-label="Export as Markdown" data-testid="export-note">
        <Icon name="download" />
      </button>
      <button className="icon-btn" onClick={trash.run} disabled={locked} title="Move to Trash" aria-label="Move to Trash" data-testid="delete-note">
        <Icon name="trash" />
      </button>
    </>
  )
}
