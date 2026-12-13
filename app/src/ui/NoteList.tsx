import {forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject} from 'react'
import {Link, useNavigate} from '@tanstack/react-router'
import {inHeldOrder} from '../lib/held-order'
import {hitLine, snippet, UNTITLED, type Note} from '../lib/model'
import {scopeName, withOpenAt, type Search} from '../lib/scope'
import {terms, type Found} from '../lib/search'
import {groups} from '../lib/versions'
import {when} from '../lib/when'
import {useDay} from './day-clock'
import {useLeave} from './history'
import {Icon} from './icons'
import {opensNote} from './note-place'
import {ImportLine, ListFiles, useDropFiles} from './ListFiles'
import {useSingleKeys} from './local-prefs'
import {useImport} from './markdown-files'
import type {World} from './world'

const HUB = 3
const PAGE = 100
const ANNOUNCE_AFTER_MS = 300

export const marker = (words: string[]) => (words.length ? new RegExp(`(${[...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi') : null)

export const highlight = (text: string, re: RegExp | null): ReactNode => (re ? text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part)) : text)


const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const heard = (title: string, notebook: string | undefined, edited: string, versions: number, linked: number) =>
  [title, notebook && `in ${notebook}`, edited && `edited ${edited}`, versions > 0 && plural(versions, 'version'), linked > 0 && plural(linked, 'linked note')].filter(Boolean).join(', ')

const STEP: Record<string, 'nextElementSibling' | 'previousElementSibling'> = {ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling'}

const focusLost = () => {
  const a = document.activeElement
  return !a || a === document.body || !a.checkVisibility()
}

export type ListHandle = {search: () => void; menu: () => void; row: (id: string) => boolean}
type Props = {w: World; s: Search; found: Found; onMenu: () => void; onNew: (() => void) | null; onOpen: (id: string) => void}

export const NoteList = forwardRef<ListHandle, Props>(function NoteList({w, s, found, onMenu, onNew, onOpen}, handle) {
  const {marks: words} = found
  useDay()
  const navigate = useNavigate()
  const searchRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  const rowsRef = useRef<HTMLDivElement>(null)
  const notes = useHeldOrder(found.notes, rowsRef)
  const [cursor, setCursor] = useState(s.n)
  const active = notes.some((n) => n.id === cursor) ? cursor : notes[0]?.id
  const rowEl = (id?: string) => (id ? rowsRef.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"]`) : null)

  useImperativeHandle(handle, () => ({
    search: () => searchRef.current?.focus(),
    menu: () => menuRef.current?.focus(),
    row: (id) => {
      const el = rowEl(id) ?? rowEl(active)
      if (!el?.checkVisibility()) return false
      el.focus()
      return true
    },
  }))

  useEffect(() => {
    if (!s.n) return
    setCursor(s.n)
    rowEl(s.n)?.scrollIntoView({block: 'nearest'})
  }, [s.n])
  useLeave(s.n, (left) => !s.n && focusLost() && rowEl(left)?.focus())

  const onKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-note-id]')
    const step = STEP[e.key]
    if (row && step) (e.preventDefault(), (row[step] as HTMLElement | null)?.focus())
    else if (row && e.key === 'Enter') {
      e.preventDefault()
      navigate({to: '/', search: {...s, n: row.dataset.noteId}, ...opensNote})
      onOpen(row.dataset.noteId!)
    }
  }
  const [q, setQ] = useState(s.q ?? '')
  const [keys] = useSingleKeys()
  const sent = useRef<string[]>([])
  useEffect(() => {
    const now = s.q ?? ''
    const at = sent.current.indexOf(now)
    sent.current = at === -1 ? [] : sent.current.slice(at + 1)
    if (at === -1) setQ(now)
  }, [s.q])
  const query = s.q?.trim() ?? ''
  const searching = terms(query).length > 0
  const count = plural(notes.length, 'note')
  const noMatches = `Nothing matches “${query}”.`
  const result = notes.length ? `${count} match${notes.length === 1 ? 'es' : ''} “${query}”.` : noMatches
  const [announcement, setAnnouncement] = useState({text: '', alternate: false})
  const latest = useRef(result)
  latest.current = result
  useEffect(() => {
    if (q !== (s.q ?? '')) return
    if (!searching) return setAnnouncement((previous) => previous.text ? {...previous, text: ''} : previous)
    const timer = setTimeout(() => {
      setAnnouncement((previous) => ({text: latest.current, alternate: !previous.alternate}))
    }, ANNOUNCE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [q, s.q, searching])
  const scopeDot = !searching && s.nb
  const {shown, more} = useShown(notes, s, rowsRef)
  const re = useMemo(() => marker(words), [words])
  const place = useMemo(() => new Map(notes.map((n, i) => [n.id, i + 1])), [notes])
  const snipId = useId()
  const io = useImport(w, s)
  const drop = useDropFiles(io)
  const setQuery = (v: string) => {
    setQ(v)
    sent.current.push(v)
    navigate({to: '/', search: (prev: Search) => ({...prev, q: v || undefined}), replace: true})
  }
  const clearSearch = () => {
    searchRef.current?.focus()
    setQuery('')
  }
  const onSearchKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && q) {
      e.preventDefault()
      e.stopPropagation()
      clearSearch()
    } else if (e.key === 'ArrowDown') {
      const row = rowEl(active)
      if (row) (e.preventDefault(), row.focus())
    }
  }
  return (
    <section className={`list${drop.over ? ' drop' : ''}`} aria-label="Notes" {...drop.on}>
      <div className="mhead">
        <button ref={menuRef} className="icon-btn" onClick={onMenu} aria-label="Notebooks" aria-haspopup="dialog">
          <Icon name="menu" />
        </button>
        <span className="mt">{scopeName(s, w.shelf)}</span>
        <button className="icon-btn" onClick={onNew ?? undefined} aria-label="New note">
          <Icon name="plus" />
        </button>
      </div>
      <div className="bar">
        <div className="search">
          <label className="search-field">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Search notes"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search notes"
              aria-keyshortcuts={keys ? '/' : undefined}
              value={q}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeys}
              data-testid="search"
            />
          </label>
          {q && <button type="button" className="icon-btn search-clear" aria-label="Clear search" onClick={clearSearch}>×</button>}
          {keys && <kbd aria-hidden="true">/</kbd>}
        </div>
      </div>
      <div className="list-h" data-testid="list-head">
        {scopeDot && <span className="dot" style={{background: w.shelf.colour(s.nb!)}} />}
        <b>{scopeName(s, w.shelf)}</b>
        <span>{count}</span>
        <span className="sort">{searching ? 'Best match' : 'Recent ↓'}</span>
        <ListFiles w={w} nb={scopeDot || undefined} io={io} />
      </div>
      <div className="search-status" role="status" aria-atomic="true">{announcement.alternate ? '' : announcement.text}</div>
      <div className="search-status" role="status" aria-atomic="true">{announcement.alternate ? announcement.text : ''}</div>
      <ImportLine io={io} />
      <div className="rows" role={shown.length ? 'listbox' : undefined} aria-label={shown.length ? `${searching ? `Notes matching “${query}”` : scopeName(s, w.shelf)}, ${count}` : undefined} ref={rowsRef} onKeyDown={onKeys}>
        {notes.length === 0 && <div className="empty">{searching ? noMatches : keys ? 'No notes here yet. Press N to write one.' : 'No notes here yet.'}</div>}
        {shown.map((n, i) => {
          const d = w.links.degree(n.id)
          const nb = w.shelf.byId.get(n.notebook ?? '')
          const versions = n.conflicts.length > 0 ? groups(n.conflicts).length + 1 : 0
          const edited = when(n.updatedAt)
          return (
            <Link key={n.id} to="/" search={{...s, n: n.id}} {...opensNote} className={`row${n.id === s.n ? ' sel' : ''}`} role="option" aria-selected={n.id === s.n} aria-label={heard(n.title || UNTITLED, nb?.name, edited, versions, d)} aria-describedby={`${snipId}-${i}`} aria-setsize={notes.length} aria-posinset={place.get(n.id)} tabIndex={n.id === active ? 0 : -1} onFocus={() => setCursor(n.id)} data-testid="note-row" data-note-id={n.id}>
              <div className="row-top">
                <span className={`row-title${n.title ? '' : ' untitled'}`} data-testid="note-title">
                  {highlight(n.title || UNTITLED, re)}
                </span>
                <span className="row-date">{edited}</span>
              </div>
              <div className="row-bot">
                <span className="dot" style={{background: w.shelf.colour(n.notebook)}} title={nb?.name} data-testid="note-notebook" data-notebook={nb?.name ?? ''} />
                <span className="row-snip" id={`${snipId}-${i}`}>{highlight(hitLine(n, words, w.links.title) ?? snippet(n, w.links.title), re)}</span>
                {versions > 0 && <span className="row-clash" title="Kept both versions" data-testid="note-conflict">{versions} versions</span>}
                {d > 0 && (
                  <span className={`lk${d >= HUB ? ' hub' : ''}`} title={plural(d, 'linked note')}>
                    <Icon name="link" />
                    {d}
                  </span>
                )}
              </div>
            </Link>
          )
        })}
        {more && <div className="more" data-more aria-hidden="true" />}
      </div>
    </section>
  )
})

function useHeldOrder(notes: Note[], rows: RefObject<HTMLDivElement | null>): Note[] {
  const [held, setHeld] = useState<Note[] | null>(null)
  const latest = useRef(notes)
  latest.current = notes
  useEffect(() => {
    const el = rows.current!
    let press: AbortController | undefined
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return
      press?.abort()
      const mine = (press = new AbortController())
      setHeld(latest.current)
      const up = () => (mine.abort(), setTimeout(() => press === mine && setHeld(null)))
      for (const type of ['pointerup', 'pointercancel', 'contextmenu']) addEventListener(type, up, {capture: true, signal: mine.signal})
      addEventListener('blur', up, {signal: mine.signal})
    }
    el.addEventListener('pointerdown', down)
    return () => (el.removeEventListener('pointerdown', down), press?.abort())
  }, [rows])
  return useMemo(() => (held ? inHeldOrder(held, notes) : notes), [held, notes])
}

function useShown(notes: Note[], s: Search, rows: RefObject<HTMLDivElement | null>): {shown: Note[]; more: boolean} {
  const [pages, setPages] = useState(1)
  const pin = useRef({scope: '', at: -1})
  useEffect(() => setPages(1), [s.q, s.nb, s.tag])
  const count = pages * PAGE
  const more = count < notes.length
  useEffect(() => {
    const end = rows.current?.querySelector('[data-more]')
    if (!end) return
    const seen = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setPages((p) => p + 1), {root: rows.current, rootMargin: '600px'})
    seen.observe(end)
    return () => seen.disconnect()
  }, [count, notes])
  const scope = `${s.n}|${s.q}|${s.nb}|${s.tag}`
  if (pin.current.scope !== scope) pin.current = {scope, at: notes.slice(0, count).some((n) => n.id === s.n) ? -1 : count}
  return {shown: withOpenAt(notes, count, s.n, pin.current.at), more}
}
