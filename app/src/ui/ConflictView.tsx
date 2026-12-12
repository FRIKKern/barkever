import {useEffect, useId, useRef, useState, type CSSProperties, type ReactNode} from 'react'
import {UNTITLED, type Block, type Conflict, type Note, type Title} from '../lib/model'
import type {Search} from '../lib/scope'
import {groups} from '../lib/versions'
import {when} from '../lib/when'
import {deviceId} from '../replica/db'
import {recorded} from '../lib/saver'
import {dismissVersion, keepVersion} from '../replica/local'
import {NoteDocument} from './NoteDocument'
import type {World} from './world'

const yours = (by?: string) => !!by && (by === deviceId() || by === `${deviceId()}~tab`)

type Version = {label: string; title?: string; tags?: string[]; notebook?: string | null; blocks: Block[]; clash: Set<string>}
type Display = {s: Search; title: Title; notebookName: (id: string | null | undefined) => string}
type Kind = 'keep' | 'dismiss'
// `wrote` is what the write answered: true when this press removed the version, false when it was already gone
// (another device or tab resolved it first), undefined while it is still saving. `gone` is set once the version has
// left the list on screen. Only both together say what happened, in either order.
type Pending = {key: string; kind: Kind; at: number; done: string; elsewhere: string; wrote?: boolean; gone?: boolean}
// true: this write removed it. false: nothing to remove, it was already gone. undefined: the write failed.
export type Resolve = (kind: Kind, note: Note, c: Conflict) => Promise<boolean | undefined>

const UNSEEN: CSSProperties = {position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap', border: 0}

export const resolve: Resolve = (kind, note, c) =>
  recorded(note.id, kind === 'keep' ? keepVersion(note.id, c._key, {title: note.title, body: {blocks: note.blocks}}) : dismissVersion(note.id, c._key))

const shown = (root: ParentNode | null, kind: Kind) => [...(root?.querySelectorAll<HTMLElement>(`[data-testid=${kind}-version]`) ?? [])].filter((b) => !b.closest('details:not([open])'))

const lost = () => !document.activeElement || document.activeElement === document.body

function Column({v, id, testId, display, children}: {v: Version; id: string; testId: string; display: Display; children?: ReactNode}) {
  const mark = (key: string) => (v.clash.has(key) ? ' clash' : '')
  return (
    <div className="kb-col" role="group" aria-labelledby={id} data-testid={testId}>
      <div className="kb-label" id={id}>
        {v.label}
      </div>
      <div className={`kb-title${mark('title')}`}>{v.title || UNTITLED}</div>
      {v.clash.has('notebook') && <div className="kb-part clash" data-testid="kb-notebook">{display.notebookName(v.notebook)}</div>}
      {v.clash.has('tags') && <div className="kb-part clash" data-testid="kb-tags">{v.tags?.length ? v.tags.map((t) => `#${t}`).join(' ') : 'No tags'}</div>}
      <NoteDocument
        blocks={v.blocks}
        s={display.s}
        title={display.title}
        blockAttributes={(b) => (typeof b.id === 'string' ? {'data-block-id': b.id, 'data-clash': v.clash.has(`body:${b.id}`)} : undefined)}
      />
      {children}
    </div>
  )
}

// A held Enter or Space repeats. After Keep or Dismiss, focus moves to the same button on the next version, so a
// repeat would act on that version too (on main focus was lost after a press, so a repeat did nothing).
export const noRepeat = (e: {repeat: boolean; key: string; preventDefault: () => void}) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
}

function Copy({c, display, onAct}: {c: Conflict; display: Display; onAct: (kind: Kind, c: Conflict, button: HTMLElement) => void}) {
  const id = useId()
  const v = {label: `${yours(c.by) ? 'Your version' : 'Other version'} · ${when(c.at)}`, title: c.title, tags: c.tags, notebook: c.notebook?._ref, blocks: c.body?.blocks ?? [], clash: new Set(c.clash)}
  return (
    <Column v={v} id={id} testId="conflict-other" display={display}>
      <div className="kb-acts">
        <button className="kb-act" onClick={(e) => onAct('keep', c, e.currentTarget)} onKeyDown={noRepeat} aria-describedby={id} data-testid="keep-version">
          Keep this
        </button>
        <button className="kb-act" onClick={(e) => onAct('dismiss', c, e.currentTarget)} onKeyDown={noRepeat} aria-describedby={id} data-testid="dismiss-version">
          Dismiss
        </button>
      </div>
    </Column>
  )
}

type Props = {note: Note; w: World; s: Search; onKeep: () => void; onGone: () => void; act?: Resolve}

export function ConflictView({note, w, s, onKeep, onGone, act = resolve}: Props) {
  const view = useRef<HTMLDetailsElement>(null)
  const pending = useRef<Pending | null>(null)
  const [said, setSaid] = useState<{n: number; text: string} | null>(null)
  const mineId = useId()
  const lanes = groups(note.conflicts)
  const keys = note.conflicts.map((c) => c._key).join('\n')
  const left = lanes.length ? `${lanes.length + 1} versions kept.` : 'No other versions left.'
  const leftNow = useRef(left)
  leftNow.current = left

  // Says once what happened, when the write has answered and the version has left the list. A write that found the
  // version already gone did nothing here, so it must not be reported as this press's Keep or Dismiss.
  const settle = (p: Pending) => {
    if (p.wrote === undefined || !p.gone) return
    pending.current = null
    setSaid((x) => ({n: (x?.n ?? 0) + 1, text: `${p.wrote ? p.done : p.elsewhere} ${leftNow.current}`}))
  }

  useEffect(() => {
    const p = pending.current
    if (!p || note.conflicts.some((c) => c._key === p.key)) return
    p.gone = true
    settle(p)
    if (!lost()) return
    const same = shown(view.current, p.kind)
    const to = same[Math.min(p.at, same.length - 1)] ?? view.current?.querySelector('summary')
    if (to) to.focus()
    else onGone()
  }, [keys])

  const onAct = (kind: Kind, c: Conflict, button: HTMLElement) => {
    if (pending.current?.key === c._key) return
    const who = `${yours(c.by) ? 'your version' : 'the other version'} (${when(c.at)})`
    const p: Pending = {key: c._key, kind, at: Math.max(0, shown(view.current, kind).indexOf(button)), done: kind === 'keep' ? `Kept ${who}.` : `Dismissed ${who}.`, elsewhere: `${who[0].toUpperCase()}${who.slice(1)} was already resolved elsewhere.`}
    pending.current = p
    if (kind === 'keep') onKeep()
    void act(kind, note, c).then((ok) => {
      if (pending.current !== p) return
      if (ok === undefined) pending.current = null
      else {
        p.wrote = ok
        settle(p)
      }
    })
  }

  const display: Display = {s, title: w.links.title, notebookName: (id) => (id ? (w.shelf.byId.get(id)?.name ?? 'Unknown notebook') : 'No notebook')}
  const mine = {label: 'This version', title: note.title, tags: note.tags, notebook: note.notebook, blocks: note.blocks, clash: new Set(note.conflicts.flatMap((c) => c.clash))}
  return (
    <>
      {lanes.length > 0 && (
        <details className="keep-both" ref={view} data-testid="conflict" aria-label="Kept versions">
          <summary className="kb-head">
            Edited in two places · {lanes.length + 1} versions kept
          </summary>
          <div className="kb-cols">
            <Column v={mine} id={mineId} testId="conflict-mine" display={display} />
            {lanes.map(({latest, earlier}) => (
              <div className="kb-lane" key={latest._key} data-testid="conflict-lane">
                <Copy c={latest} display={display} onAct={onAct} />
                {earlier.length > 0 && (
                  <details className="kb-earlier">
                    <summary>{earlier.length} earlier</summary>
                    {earlier.map((c) => (
                      <Copy key={c._key} c={c} display={display} onAct={onAct} />
                    ))}
                  </details>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      <div role="status" style={UNSEEN} data-testid="conflict-said">
        {said && <span key={said.n}>{said.text}</span>}
      </div>
    </>
  )
}
