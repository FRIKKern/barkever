import {useRef} from 'react'
import {useQuery, useQueryClient} from '@tanstack/react-query'
import {dismissDropped, droppedStarsQuery, stuckQuery} from '../lib/library'
import {syncStatus} from '../lib/local-copy'
import {useUnsynced} from '../lib/saver'
import {useDay} from './day-clock'
import {Link} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {UNTITLED, type Notebook} from '../lib/model'
import type {Reach} from '../lib/online'
import type {Search} from '../lib/scope'
import {dayId, dayKey} from '../lib/today'
import {useDrawer} from './drawer'
import {Icon} from './icons'
import {MiniMap} from './MiniMap'
import {SideTags} from './SideTags'
import {SignOut} from './SignOut'
import {toggleTheme, useSingleKeys} from './local-prefs'
import type {World} from './world'

const RECENT_SHOWN = 5
const TOO_BIG = 'searchable_text_too_large'

type Props = {w: World; s: Search; reach: Reach; localCopy: boolean; modal: boolean; onNew: (() => void) | null; onToday: (() => void) | null; onPick: (note?: string) => void}

export function Sidebar({w, s, reach, localCopy, modal, onNew, onToday, onPick}: Props) {
  const self = useRef<HTMLElement>(null)
  useDrawer(self, modal, () => onPick())
  const pending = useUnsynced()
  const refused = useQuery(stuckQuery).data ?? []
  const tooBig = refused.filter((x) => x.why.includes(TOO_BIG))
  const stuck = refused.filter((x) => !x.why.includes(TOO_BIG))
  const dropped = useQuery(droppedStarsQuery).data ?? []
  const qc = useQueryClient()
  const day = useDay()
  const [keys, toggleKeys] = useSingleKeys()
  const {lib, shelf, prefs, links, perNotebook, tags} = w
  const count = (id: string) => shelf.scope(id).reduce((sum, nb) => sum + (perNotebook.get(nb) ?? 0), 0)
  const scoped = s.view || (!s.q && (s.nb || s.tag))
  const nbItem = (nb: Notebook, child = false) => (
    <Link key={nb.id} to="/" search={{nb: nb.id}} onClick={() => onPick()} className={`si${child ? ' child' : ''}${!s.q && s.nb === nb.id ? ' on' : ''}`} data-testid="side-notebook">
      <span className="dot" style={{background: shelf.colour(nb.id)}} />
      <span className="t">{nb.name}</span>
      <span className="n">{count(nb.id)}</span>
    </Link>
  )
  const noteItem = (id: string, icon: 'star' | 'clock', testid: string) => {
    const n = links.byId.get(id)
    const nb = shelf.byId.get(id)
    if (!n && !nb) return null
    return (
      <Link key={id} to="/" search={n ? {...s, q: undefined, view: undefined, n: id} : {nb: id}} {...(n ? opensNote : undefined)} onClick={() => onPick(n && id)} className={`si${s.n === id ? ' on' : ''}`} data-testid={testid}>
        <Icon name={icon} />
        <span className="t">{n ? n.title || UNTITLED : nb!.name}</span>
      </Link>
    )
  }
  const shortcuts = prefs.shortcuts.map((id) => noteItem(id, 'star', 'side-shortcut')).filter(Boolean)
  const recents = prefs.recents.filter((id) => links.byId.has(id)).slice(0, RECENT_SHOWN)

  return (
    <aside ref={self} className="sidebar" aria-label="Notebooks" role={modal ? 'dialog' : undefined} aria-modal={modal || undefined}>
      <div className="bar">
        <div className="brand">
          <Icon name="brand" />
          Barkever
        </div>
        {modal && (
          <button className="icon-btn drawer-close" onClick={() => onPick()} title="Close" aria-label="Close" data-testid="drawer-close">
            <Icon name="close" />
          </button>
        )}
      </div>
      <button className="new-note" onClick={onNew ?? undefined} disabled={!onNew} aria-keyshortcuts={keys ? 'N' : undefined} data-testid="new-note">
        <Icon name="plus" />
        New note
        {keys && <kbd aria-hidden="true">N</kbd>}
      </button>
      <nav className="side-scroll">
        <Link to="/" search={{}} onClick={() => onPick()} className={`si${scoped || s.q ? '' : ' on'}`} data-testid="side-all">
          <Icon name="notes" />
          All notes
          <span className="n">{lib.notes.length}</span>
        </Link>
        <button className={`si${s.n === dayId(dayKey(day)) ? ' on' : ''}`} onClick={onToday ?? undefined} disabled={!onToday} aria-keyshortcuts={keys ? 'T' : undefined} data-testid="side-today">
          <Icon name="day" />
          Today
          {keys && <kbd className="n" aria-hidden="true">T</kbd>}
        </button>
        <Link to="/" search={{view: 'tasks'}} onClick={() => onPick()} className={`si${s.view === 'tasks' ? ' on' : ''}`} data-testid="side-tasks">
          <Icon name="tasks" />
          Tasks
          <span className="n">{w.tasks.open}</span>
        </Link>
        <Link to="/" search={{...s, view: 'map'}} onClick={() => onPick()} className="si" aria-keyshortcuts={keys ? 'M' : undefined} data-testid="side-map">
          <Icon name="map" />
          Map
          {keys && <kbd className="n" aria-hidden="true">M</kbd>}
        </Link>
        <Link to="/" search={{view: 'trash'}} onClick={() => onPick()} className={`si${s.view === 'trash' ? ' on' : ''}`} data-testid="side-trash">
          <Icon name="trash" />
          Trash
          <span className="n">{w.trash.length || ''}</span>
        </Link>
        <div className="side-h">Notebooks</div>
        {shelf.roots.map((nb) => [nbItem(nb), ...shelf.children(nb.id).map((c) => nbItem(c, true))])}
        <div className="side-h">Shortcuts</div>
        {shortcuts.length ? shortcuts : <div className="side-none">Star a note to keep it here.</div>}
        {dropped.map((x) => (
          <div key={x.id} className="side-dropped" data-testid="star-dropped" role="status">
            <span className="t">
              Couldn’t {x.on ? 'star' : 'unstar'} “{links.byId.get(x.id)?.title || UNTITLED}”.
            </span>
            <button className="icon-btn" onClick={() => dismissDropped(qc, x.id)} aria-label="Dismiss" data-testid="star-dropped-dismiss">
              ×
            </button>
          </div>
        ))}
        {tooBig.map((x) => (
          <Link key={x.id} to="/" search={{...s, q: undefined, n: x.id}} {...opensNote} onClick={() => onPick(x.id)} className="side-dropped" data-testid="sync-too-big" role="status">
            Too many versions of “{links.byId.get(x.id)?.title || UNTITLED}” to sync. Resolve some to continue.
          </Link>
        ))}
        {recents.length > 0 && <div className="side-h">Recent</div>}
        {recents.map((id) => noteItem(id, 'clock', 'side-recent'))}
        <SideTags tags={tags} s={s} onPick={() => onPick()} />
        <MiniMap w={w} sel={s.n} />
      </nav>
      <div className="side-set">
        <label className="switch">
          <input type="checkbox" checked={keys} onChange={toggleKeys} data-testid="single-keys-switch" />
          Single-key shortcuts
        </label>
      </div>
      <div className="side-foot">
        <span className={`dot${reach === 'online' && !localCopy ? '' : ' off'}`} />
        <span data-testid="sync-status">{syncStatus(reach, pending, localCopy)}</span>
        {stuck.length > 0 && (
          <span className="stuck" data-testid="sync-stuck" title={stuck.map((x) => `${x.id}: ${x.why}`).join('\n')}>
            · {stuck.length} not accepted, retrying
          </span>
        )}
        <button className="icon-btn" onClick={toggleTheme} title="Light / dark" aria-label="Toggle theme">
          <Icon name="theme" />
        </button>
        <SignOut />
      </div>
    </aside>
  )
}
