import {useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode} from 'react'
import {Link} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {linkContext, UNTITLED, type Note} from '../lib/model'
import type {Search} from '../lib/scope'
import {AskPanel} from './Ask'
import {Cluster} from './Cluster'
import {Icon} from './icons'
import {hideRail, RAIL_ID} from './NoteTools'
import {LinkGraph} from './LinkGraph'
import type {World} from './world'

type Props = {w: World; s: Search; note: Note; onRail: () => void}
type Tab = 'links' | 'cluster' | 'ask'

const TABS: {id: Tab; name: string; mark?: string; testid?: string}[] = [
  {id: 'links', name: 'Connections'},
  {id: 'cluster', name: 'Cluster', testid: 'cluster-tab'},
  {id: 'ask', name: 'Ask', mark: '✨ ', testid: 'ask-tab'},
]
const TAB_KEYS: Record<string, (at: number) => number> = {ArrowRight: (at) => at + 1, ArrowLeft: (at) => at - 1, Home: () => 0, End: () => TABS.length - 1}
const plainClick = (e: MouseEvent) => !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

export function Rail({w, s, note, onRail}: Props) {
  const [lit, setLit] = useState<{on: string; id: string} | null>(null)
  const [tab, setTab] = useState<Tab>('links')
  const uid = useId()
  const linksPanel = useRef<HTMLDivElement>(null)
  const follow = useRef<{to: string; from: Element | null} | null>(null)
  const hover = lit?.on === note.id ? lit.id : null
  const setHover = (id: string | null) => setLit(id ? {on: note.id, id} : null)
  const ins = w.links.backs(note.id)
  const outs = w.links.outs(note.id)
  const shared = w.links.sharesTag(note.id, 4)
  const tabId = (t: Tab) => `${uid}-${t}-tab`
  const panelId = (t: Tab) => `${uid}-${t}`

  const onFollow = (to: string) => void (follow.current = {to, from: document.activeElement})
  useEffect(() => {
    const f = follow.current
    if (f?.to !== note.id) return
    follow.current = null
    const on = document.activeElement
    if (!on || on === document.body || on === f.from) linksPanel.current?.focus()
  }, [note.id])

  const stepTab = (e: KeyboardEvent) => {
    const step = TAB_KEYS[e.key]
    if (!step) return
    e.preventDefault()
    const next = TABS[(step(TABS.findIndex((t) => t.id === tab)) + TABS.length) % TABS.length].id
    setTab(next)
    document.getElementById(tabId(next))?.focus()
  }

  const row = (id: string, context: string, testid: string) => {
    const m = w.links.byId.get(id)!
    return (
      <li key={id}>
        <Link
          to="/"
          search={{...s, n: id}}
          {...opensNote}
          className={`rel-row${hover === id ? ' hl' : ''}`}
          onClick={(e) => plainClick(e) && onFollow(id)}
          onMouseEnter={() => setHover(id)}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover(id)}
          onBlur={() => setHover(null)}
          data-testid={testid}
        >
          <span className="t">
            <span className="dot" style={{background: w.shelf.colour(m.notebook)}} />
            {m.title || UNTITLED}
          </span>
          {context && <span className="c">{context}</span>}
        </Link>
      </li>
    )
  }
  const section = (key: string, heading: string, count: number | null, rows: ReactNode[], empty?: string) => (
    <section className="rel" aria-labelledby={`${uid}-${key}`}>
      <h4 id={`${uid}-${key}`}>
        {heading}
        {count !== null && (
          <>
            {' '}
            <span aria-hidden="true">·</span> {count}
          </>
        )}
      </h4>
      {rows.length ? (
        <ul className="rel-list" role="list">
          {rows}
        </ul>
      ) : (
        <div className="rel-empty">{empty}</div>
      )}
    </section>
  )

  return (
    <aside className="rail" id={RAIL_ID} aria-label="Connections panel">
      <div className="bar rail-bar">
        <div className="seg" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} id={tabId(t.id)} role="tab" aria-selected={tab === t.id} aria-controls={panelId(t.id)} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={stepTab} data-testid={t.testid}>
              {t.mark && <span aria-hidden="true">{t.mark}</span>}
              {t.name}
            </button>
          ))}
        </div>
        <button className="icon-btn" onClick={() => hideRail(onRail)} title="Hide connections" aria-label="Hide connections">
          <Icon name="rail" />
        </button>
      </div>
      <div className="rail-body" id={panelId('links')} role="tabpanel" aria-label={`Connections of ${note.title || UNTITLED}`} tabIndex={-1} ref={linksPanel} hidden={tab !== 'links'} data-testid="links-panel">
        <LinkGraph w={w} note={note} hover={hover} onHover={setHover} onOpen={onFollow} />
        {section('in', 'Linked from', ins.length, ins.map((id) => row(id, linkContext(w.links.byId.get(id)!.blocks, note.id, w.links.title), 'linked-from')), 'No note links here yet.')}
        {section('out', 'Links to', outs.length, outs.map((id) => row(id, '', 'links-to')), 'This note links nowhere yet.')}
        {shared.length > 0 && section('tag', 'Shares a tag', null, shared.map((id) => row(id, `#${w.links.byId.get(id)!.tags.filter((t) => note.tags.includes(t)).join(' #')}`, 'shares-tag')))}
      </div>
      <div className="rail-body" id={panelId('cluster')} role="tabpanel" aria-labelledby={tabId('cluster')} hidden={tab !== 'cluster'}>
        {tab === 'cluster' && <Cluster w={w} note={note} />}
      </div>
      <div className="rail-body" id={panelId('ask')} role="tabpanel" aria-labelledby={tabId('ask')} hidden={tab !== 'ask'}>
        <AskPanel w={w} s={s} />
      </div>
    </aside>
  )
}
