import {forwardRef, useEffect, useId, useImperativeHandle, useRef, useState, type FocusEvent} from 'react'
import {Link, useNavigate, useRouter} from '@tanstack/react-router'
import {noteScroller, opensNote} from './note-place'
import {snippet, UNTITLED, type Note} from '../lib/model'
import {recorded} from '../lib/saver'
import {scopeName, type Search} from '../lib/scope'
import {deletedLine, emptiedLine, emptyAsk, foreverAsk, linkedFrom, nextInPlace, notDeletedLine, notRestoredLine, restoredLine} from '../lib/trash'
import {deleteForever, restoreNote} from '../replica/local'
import {NoteDocument} from './NoteDocument'
import {When} from './day-clock'
import type {BackStep} from './history'
import {Icon} from './icons'
import type {World} from './world'
import {emptyTrashLine, outLine, unsureDeletedLine, unsureRestoredLine} from '../lib/trash'
import {trashState} from '../replica/local'
import {hear} from './heard'

const NOTICE_MS = 8000

export type TrashHandle = {menu: () => void}
type ListProps = {w: World; s: Search; onMenu: () => void}
type Said = {text: string; retry?: () => void; id?: string; control?: string}
type Spot = {el: HTMLElement; id?: string; control?: string}

// One Restore or Delete forever per note at a time, across the Trash list and the open trashed note, so a second
// press while the first is still writing neither writes twice nor says twice.
const busy = new Set<string>()

function useAlive() {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  return alive
}

type Say = (said: Said | null) => void

function useTrashActions(say: Say = () => {}, unsay: (id: string) => void = () => {}) {
  const navigate = useNavigate()
  const router = useRouter()
  const alive = useAlive()
  // Read where the user is when the answer lands, not where they were when they pressed.
  const viewing = (id: string) => (router.state.location.search as Search).n === id
  const once = (id: string, run: () => Promise<void>) => {
    if (busy.has(id)) return
    busy.add(id)
    void run().finally(() => busy.delete(id))
  }
  const failed = async (n: Note, sure: string, unsure: string, retry: () => void, control: string) => {
    const where = await trashState(n.id)
    if (!alive.current) return
    say(where === 'out' ? {text: outLine(n)} : {text: where === 'trash' ? sure : unsure, retry, id: n.id, control})
  }
  const restore = (n: Note) =>
    once(n.id, async () => {
      const done = await recorded(n.id, restoreNote(n.id).then(() => true))
      if (!alive.current) return
      if (!done) return failed(n, notRestoredLine(n), unsureRestoredLine(n), () => restore(n), 'trash-restore')
      if (!viewing(n.id)) return say({text: restoredLine(n)})
      hear(restoredLine(n))
      void navigate({to: '/', search: (prev: Search) => ({...prev, view: undefined, n: n.id}), ...opensNote})
    })
  const erase = (n: Note) =>
    once(n.id, async () => {
      const done = await recorded(n.id, deleteForever(n.id))
      if (!alive.current) return
      if (done === undefined) return failed(n, notDeletedLine(n), unsureDeletedLine(n), () => erase(n), 'trash-forever')
      if (!done) return unsay(n.id)
      say({text: deletedLine(n)})
      if (viewing(n.id)) void navigate({to: '/', search: (prev: Search) => ({...prev, n: undefined})})
    })
  return {restore, erase, alive, viewing}
}

function useForever(w: World, erase: (n: Note) => void) {
  return (n: Note) => {
    if (!busy.has(n.id) && confirm(foreverAsk(n, linkedFrom(w.lib.notes, [n.id])))) erase(n)
  }
}

const unusable = (el: HTMLElement) => !el.isConnected || (el as HTMLButtonElement).disabled === true

const focusLost = () => {
  const a = document.activeElement as HTMLElement | null
  return !a || a === document.body || unusable(a)
}

function useKeptPlace(trash: Note[], said: Said | null) {
  const listRef = useRef<HTMLElement>(null)
  const emptyRef = useRef<HTMLDivElement>(null)
  const spot = useRef<Spot | null>(null)
  const order = useRef<string[]>([])
  useEffect(() => {
    const before = order.current
    const left = (order.current = trash.map((n) => n.id))
    const was = spot.current
    if (!was || !unusable(was.el) || !focusLost()) return
    const control = (id: string | undefined, name?: string) => (id ? listRef.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"] [data-testid="${name}"]`) : null)
    const id = was.id && (left.includes(was.id) ? was.id : nextInPlace(before, was.id, left))
    const at = id ?? left[0]
    const target = at ? (control(at, was.control) ?? control(at, 'trash-open')) : emptyRef.current
    target?.focus()
  }, [trash, said])
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const el = e.target as HTMLElement
    spot.current = {el, id: el.closest<HTMLElement>('[data-note-id]')?.dataset.noteId ?? el.dataset.forNote, control: el.dataset.forControl ?? el.dataset.testid}
  }
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) spot.current = null
  }
  return {listRef, emptyRef, on: {onFocus, onBlur}}
}

function useSaid() {
  const [said, setSaid] = useState<(Said & {n: number}) | null>(null)
  const told = useRef(0)
  useEffect(() => {
    if (!said || said.retry) return
    const t = setTimeout(() => setSaid(null), NOTICE_MS)
    return () => clearTimeout(t)
  }, [said])
  const say = (next: Said | null) => setSaid(next && {...next, n: ++told.current})
  // Drops only a line about this note (a stale Try again), never another note's newer line.
  const unsay = (id: string) => setSaid((now) => (now?.id === id ? null : now))
  return [said, say, unsay] as const
}

function SaidLine({said}: {said: (Said & {n: number}) | null}) {
  return (
    <p className={`trash-said${said?.retry ? ' failed' : ''}`} role="status" data-testid="trash-said">
      {said && <span key={said.n}>{said.text}</span>}
      {said?.retry && (
        <button className="btn sm" onClick={said.retry} data-for-note={said.id} data-for-control={said.control} data-testid="trash-retry">
          Try again
        </button>
      )}
    </p>
  )
}

export const TrashList = forwardRef<TrashHandle, ListProps>(function TrashList({w, s, onMenu}, handle) {
  const menuRef = useRef<HTMLButtonElement>(null)
  useImperativeHandle(handle, () => ({menu: () => menuRef.current?.focus()}))
  const navigate = useNavigate()
  const [said, say, unsay] = useSaid()
  const {restore, erase, alive, viewing} = useTrashActions(say, unsay)
  const forever = useForever(w, erase)
  const trash = w.trash
  const place = useKeptPlace(trash, said)
  const titleId = useId()
  const sweeping = useRef(false)
  const sweep = async (all: string[]) => {
    if (sweeping.current) return
    sweeping.current = true
    const ids = all.filter((id) => !busy.has(id))
    ids.forEach((id) => busy.add(id))
    const gone: string[] = []
    const failed: string[] = []
    let unsure = 0
    try {
      for (const id of ids) {
        const done = await recorded(id, deleteForever(id))
        if (done) gone.push(id)
        else if (done === undefined) {
          const where = await trashState(id)
          if (where === 'trash') failed.push(id)
          else if (where === undefined) (failed.push(id), unsure++)
        }
      }
    } finally {
      ids.forEach((id) => busy.delete(id))
      sweeping.current = false
    }
    if (!alive.current) return
    if (failed.length) say({text: emptiedLine(gone.length, failed.length - unsure, unsure), retry: () => void sweep(failed), control: 'trash-empty'})
    else if (gone.length) say({text: emptiedLine(gone.length, 0)})
    if (gone.some(viewing)) void navigate({to: '/', search: (prev: Search) => ({...prev, n: undefined})})
  }
  const empty = () => {
    const ids = trash.map((n) => n.id)
    if (!sweeping.current && ids.length && confirm(emptyAsk(ids.length, linkedFrom(w.lib.notes, ids)))) void sweep(ids)
  }
  return (
    <section className="list" aria-label="Trash" ref={place.listRef} {...place.on}>
      <div className="mhead">
        <button ref={menuRef} className="icon-btn" onClick={onMenu} aria-label="Notebooks" aria-haspopup="dialog">
          <Icon name="menu" />
        </button>
        <span className="mt">Trash</span>
      </div>
      <div className="list-h" data-testid="list-head">
        <b>Trash</b>
        <span>
          {trash.length} note{trash.length === 1 ? '' : 's'}
        </span>
        <button className="btn trash-empty" onClick={empty} disabled={!trash.length} data-testid="trash-empty">
          Empty Trash
        </button>
      </div>
      <SaidLine said={said} />
      <div className="rows" role={trash.length ? 'list' : undefined} aria-label={trash.length ? 'Notes in Trash' : undefined}>
        {trash.length === 0 && (
          <div className="empty" tabIndex={-1} ref={place.emptyRef} data-testid="trash-empty-state">
            {emptyTrashLine}
          </div>
        )}
        {trash.map((n, i) => (
          <div key={n.id} role="listitem" className={`row trash-row${n.id === s.n ? ' sel' : ''}`} data-testid="trash-row" data-note-id={n.id}>
            <Link to="/" search={{view: 'trash', n: n.id}} {...opensNote} className="trash-open" data-testid="trash-open">
              <div className="row-top">
                <span className={`row-title${n.title ? '' : ' untitled'}`} id={`${titleId}-${i}`} data-testid="note-title">
                  {n.title || UNTITLED}
                </span>
                <span className="row-date" title="Moved to Trash">
                  <When at={n.trashed ?? ''} />
                </span>
              </div>
              <div className="row-bot">
                <span className="dot" style={{background: w.shelf.colour(n.notebook)}} />
                <span className="row-snip">{snippet(n, w.links.title)}</span>
              </div>
            </Link>
            <div className="trash-acts">
              <button className="btn" onClick={() => restore(n)} aria-describedby={`${titleId}-${i}`} data-testid="trash-restore">
                Restore
              </button>
              <button className="btn danger" onClick={() => forever(n)} aria-describedby={`${titleId}-${i}`} data-testid="trash-forever">
                Delete forever
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
})

export function TrashedNote({w, s, note, back}: {w: World; s: Search; note: Note; back: BackStep}) {
  const [said, say, unsay] = useSaid()
  const {restore, erase} = useTrashActions(say, unsay)
  const forever = useForever(w, erase)
  const path = w.shelf.path(note.notebook)
  return (
    <main className="editor" aria-label="Note" data-note-id={note.id} data-testid="trashed-note" onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && (e.preventDefault(), back.go())}>
      <div className="mhead">
        <Link className="back" to="/" search={back.to} replace onClick={(e) => (e.preventDefault(), back.go())}>
          <Icon name="back" />
          {scopeName(back.to, w.shelf)}
        </Link>
      </div>
      <div className="trash-bar" role="status" data-testid="trash-bar">
        <Icon name="trash" />
        <span className="t">In Trash since <When at={note.trashed ?? ''} />. Restore it to edit.</span>
        <button className="btn primary" onClick={() => restore(note)} data-testid="trashed-restore">
          Restore
        </button>
        <button className="btn danger" onClick={() => forever(note)} data-testid="trashed-forever">
          Delete forever
        </button>
      </div>
      <SaidLine said={said} />
      <div className="ed-scroll" {...noteScroller(note.id)}>
        <article className="doc">
          <h1 className="doc-title" data-testid="title">
            {note.title || UNTITLED}
          </h1>
          <div className="doc-meta">
            <span className="nbchip">
              <span className="dot" style={{background: w.shelf.colour(note.notebook)}} />
              {path.join(' › ') || 'No notebook'}
            </span>
            {note.tags.map((t) => (
              <span key={t} className="tag">
                #{t}
              </span>
            ))}
            <span>Edited <When at={note.updatedAt} /></span>
          </div>
          <div className="doc-body">
            <NoteDocument blocks={note.blocks} s={{...s, view: undefined}} title={w.links.title} />
          </div>
        </article>
      </div>
    </main>
  )
}

export function TrashNotice({id, onUndo, onDone}: {id: string; onUndo: () => void; onDone: () => void}) {
  useEffect(() => {
    const t = setTimeout(onDone, NOTICE_MS)
    return () => clearTimeout(t)
  }, [id])
  return (
    <div className="trash-notice" role="status" data-testid="trash-notice">
      <span>Moved to Trash</span>
      <span aria-hidden>·</span>
      <button className="btn" onClick={onUndo} data-testid="trash-undo">
        Undo
      </button>
    </div>
  )
}
