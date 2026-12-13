import {forwardRef, useEffect, useImperativeHandle, useRef, useState, type FocusEvent} from 'react'
import {Link, useNavigate} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {snippet, UNTITLED, type Note} from '../lib/model'
import {recorded} from '../lib/saver'
import {scopeName, type Search} from '../lib/scope'
import {deletedLine, emptiedLine, emptyAsk, foreverAsk, linkedFrom, nextInPlace, notDeletedLine, notRestoredLine, restoredLine} from '../lib/trash'
import {when} from '../lib/when'
import {deleteForever, restoreNote} from '../replica/local'
import {NoteDocument} from './NoteDocument'
import {noteScroller} from './note-place'
import type {BackStep} from './history'
import {Icon} from './icons'
import type {World} from './world'

const NOTICE_MS = 8000

export type TrashHandle = {menu: () => void}
type ListProps = {w: World; s: Search; onMenu: () => void}
type Said = {text: string; retry?: () => void; id?: string; control?: string}
type Spot = {el: HTMLElement; id?: string; control?: string}

function useTrashActions(w: World, s: Search, say: (said: Said | null) => void = () => {}) {
  const navigate = useNavigate()
  const restore = (n: Note) =>
    void recorded(n.id, restoreNote(n.id).then(() => true)).then((done) => {
      say(done ? {text: restoredLine(n)} : {text: notRestoredLine(n), retry: () => restore(n), id: n.id, control: 'trash-restore'})
      if (done && s.n === n.id) void navigate({to: '/', search: {n: n.id}, ...opensNote})
    })
  const erase = (n: Note) =>
    void recorded(n.id, deleteForever(n.id)).then((done) => {
      if (done === undefined) return say({text: notDeletedLine(n), retry: () => erase(n), id: n.id, control: 'trash-forever'})
      say(done ? {text: deletedLine(n)} : null)
      if (done && s.n === n.id) void navigate({to: '/', search: {...s, n: undefined}})
    })
  const forever = (n: Note) => {
    if (confirm(foreverAsk(n, linkedFrom(w.lib.notes, [n.id])))) erase(n)
  }
  return {restore, forever}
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
  return [said, (next: Said | null) => setSaid(next && {...next, n: ++told.current})] as const
}

export const TrashList = forwardRef<TrashHandle, ListProps>(function TrashList({w, s, onMenu}, handle) {
  const menuRef = useRef<HTMLButtonElement>(null)
  useImperativeHandle(handle, () => ({menu: () => menuRef.current?.focus()}))
  const navigate = useNavigate()
  const [said, say] = useSaid()
  const {restore, forever} = useTrashActions(w, s, say)
  const trash = w.trash
  const place = useKeptPlace(trash, said)
  const sweep = async (ids: string[]) => {
    const gone: string[] = []
    const failed: string[] = []
    for (const id of ids) {
      const done = await recorded(id, deleteForever(id))
      if (done) gone.push(id)
      else if (done === undefined) failed.push(id)
    }
    say(failed.length ? {text: emptiedLine(gone.length, failed.length), retry: () => void sweep(failed), control: 'trash-empty'} : gone.length ? {text: emptiedLine(gone.length, 0)} : null)
    if (s.n && gone.includes(s.n)) void navigate({to: '/', search: {view: 'trash'}})
  }
  const empty = () => {
    const ids = trash.map((n) => n.id)
    if (ids.length && confirm(emptyAsk(ids.length, linkedFrom(w.lib.notes, ids)))) void sweep(ids)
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
      <p className={`trash-said${said?.retry ? ' failed' : ''}`} role="status" data-testid="trash-said">
        {said && <span key={said.n}>{said.text}</span>}
        {said?.retry && (
          <button className="btn sm" onClick={said.retry} data-for-note={said.id} data-for-control={said.control} data-testid="trash-retry">
            Try again
          </button>
        )}
      </p>
      <div className="rows" role="list" aria-label="Notes in Trash">
        {trash.length === 0 && (
          <div className="empty" tabIndex={-1} ref={place.emptyRef} data-testid="trash-empty-state">
            Trash is empty. Deleted notes wait here until you restore them.
          </div>
        )}
        {trash.map((n) => (
          <div key={n.id} role="listitem" className={`row trash-row${n.id === s.n ? ' sel' : ''}`} data-testid="trash-row" data-note-id={n.id}>
            <Link to="/" search={{view: 'trash', n: n.id}} {...opensNote} className="trash-open" data-testid="trash-open">
              <div className="row-top">
                <span className={`row-title${n.title ? '' : ' untitled'}`} data-testid="note-title">
                  {n.title || UNTITLED}
                </span>
                <span className="row-date" title="Moved to Trash">
                  {when(n.trashed ?? '')}
                </span>
              </div>
              <div className="row-bot">
                <span className="dot" style={{background: w.shelf.colour(n.notebook)}} />
                <span className="row-snip">{snippet(n, w.links.title)}</span>
              </div>
            </Link>
            <div className="trash-acts">
              <button className="btn" onClick={() => restore(n)} data-testid="trash-restore">
                Restore
              </button>
              <button className="btn danger" onClick={() => forever(n)} data-testid="trash-forever">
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
  const {restore, forever} = useTrashActions(w, s)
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
        <span className="t">In Trash since {when(note.trashed ?? '')}. Restore it to edit.</span>
        <button className="btn primary" onClick={() => restore(note)} data-testid="trashed-restore">
          Restore
        </button>
        <button className="btn danger" onClick={() => forever(note)} data-testid="trashed-forever">
          Delete forever
        </button>
      </div>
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
            <span>Edited {when(note.updatedAt)}</span>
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
