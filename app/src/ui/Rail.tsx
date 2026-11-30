import {useState, type KeyboardEvent} from 'react'
import {Link} from '@tanstack/react-router'
import {linkContext, UNTITLED, type Note} from '../lib/model'
import type {Search} from '../lib/scope'
import {AskPanel} from './Ask'
import {Cluster} from './Cluster'
import {Icon} from './icons'
import {LinkGraph} from './LinkGraph'
import type {World} from './world'

type Props = {w: World; s: Search; note: Note; onRail: () => void}
type Tab = 'links' | 'cluster' | 'ask'

const TABS: {id: Tab; label: string; testid?: string}[] = [
  {id: 'links', label: 'Connections'},
  {id: 'cluster', label: 'Cluster', testid: 'cluster-tab'},
  {id: 'ask', label: '✨ Ask', testid: 'ask-tab'},
]
const STEP: Record<string, number> = {ArrowRight: 1, ArrowLeft: -1}

export function Rail({w, s, note, onRail}: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('links')
  const ins = w.links.backs(note.id)
  const outs = w.links.outs(note.id)
  const shared = w.links.sharesTag(note.id, 4)

  const arrowTabs = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[e.key]
    if (!step) return
    e.preventDefault()
    const i = (TABS.findIndex((t) => t.id === tab) + step + TABS.length) % TABS.length
    setTab(TABS[i].id)
    ;(e.currentTarget.children[i] as HTMLElement).focus()
  }

  const row = (id: string, context: string, testid: string) => {
    const m = w.links.byId.get(id)!
    return (
      <Link
        key={id}
        to="/"
        search={{...s, n: id}}
        className={`rel-row${hover === id ? ' hl' : ''}`}
        onMouseEnter={() => setHover(id)}
        onMouseLeave={() => setHover(null)}
        data-testid={testid}
      >
        <span className="t">
          <span className="dot" style={{background: w.shelf.colour(m.notebook)}} />
          {m.title || UNTITLED}
        </span>
        {context && <span className="c">{context}</span>}
      </Link>
    )
  }

  return (
    <aside className="rail" aria-label="Connections">
      <div className="bar rail-bar">
        <div className="seg" role="tablist" onKeyDown={arrowTabs}>
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              data-testid={t.testid}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button className="icon-btn" onClick={onRail} title="Hide connections" aria-label="Hide connections">
          <Icon name="rail" />
        </button>
      </div>
      <div className="rail-body" hidden={tab !== 'links'}>
        <LinkGraph w={w} note={note} hover={hover} onHover={setHover} />
        <section className="rel">
          <h4>Linked from · {ins.length}</h4>
          {ins.length ? ins.map((id) => row(id, linkContext(w.links.byId.get(id)!.blocks, note.id, w.links.title), 'linked-from')) : <div className="rel-empty">No note links here yet.</div>}
        </section>
        <section className="rel">
          <h4>Links to · {outs.length}</h4>
          {outs.length ? outs.map((id) => row(id, '', 'links-to')) : <div className="rel-empty">This note links nowhere yet.</div>}
        </section>
        {shared.length > 0 && (
          <section className="rel">
            <h4>Shares a tag</h4>
            {shared.map((id) => row(id, `#${w.links.byId.get(id)!.tags.filter((t) => note.tags.includes(t)).join(' #')}`, 'shares-tag'))}
          </section>
        )}
      </div>
      {tab === 'cluster' && (
        <div className="rail-body">
          <Cluster w={w} note={note} />
        </div>
      )}
      <div className="rail-body" hidden={tab !== 'ask'}>
        <AskPanel w={w} s={s} />
      </div>
    </aside>
  )
}
