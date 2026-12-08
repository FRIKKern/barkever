import type {ReactNode} from 'react'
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

function Column({v, testId, display, children}: {v: Version; testId: string; display: Display; children?: ReactNode}) {
  const mark = (key: string) => (v.clash.has(key) ? ' clash' : '')
  return (
    <div className="kb-col" data-testid={testId}>
      <div className="kb-label">{v.label}</div>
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

function Copy({c, note, display, onKeep}: {c: Conflict; note: Note; display: Display; onKeep: () => void}) {
  const v = {label: `${yours(c.by) ? 'Your version' : 'Other version'} · ${when(c.at)}`, title: c.title, tags: c.tags, notebook: c.notebook?._ref, blocks: c.body?.blocks ?? [], clash: new Set(c.clash)}
  const keep = () => {
    onKeep()
    void recorded(note.id, keepVersion(note.id, c._key, {title: note.title, body: {blocks: note.blocks}}))
  }
  return (
    <Column v={v} testId="conflict-other" display={display}>
      <div className="kb-acts">
        <button className="kb-act" onClick={keep} data-testid="keep-version">
          Keep this
        </button>
        <button className="kb-act" onClick={() => void recorded(note.id, dismissVersion(note.id, c._key))} data-testid="dismiss-version">
          Dismiss
        </button>
      </div>
    </Column>
  )
}

export function ConflictView({note, w, s, onKeep}: {note: Note; w: World; s: Search; onKeep: () => void}) {
  if (!note.conflicts.length) return null
  const lanes = groups(note.conflicts)
  const display: Display = {s, title: w.links.title, notebookName: (id) => (id ? (w.shelf.byId.get(id)?.name ?? 'Unknown notebook') : 'No notebook')}
  const mine = {label: 'This version', title: note.title, tags: note.tags, notebook: note.notebook, blocks: note.blocks, clash: new Set(note.conflicts.flatMap((c) => c.clash))}
  return (
    <details className="keep-both" data-testid="conflict" aria-label="Kept versions">
      <summary className="kb-head">
        Edited in two places · {lanes.length + 1} versions kept
      </summary>
      <div className="kb-cols">
        <Column v={mine} testId="conflict-mine" display={display} />
        {lanes.map(({latest, earlier}) => (
          <div className="kb-lane" key={latest._key} data-testid="conflict-lane">
            <Copy c={latest} note={note} display={display} onKeep={onKeep} />
            {earlier.length > 0 && (
              <details className="kb-earlier">
                <summary>{earlier.length} earlier</summary>
                {earlier.map((c) => (
                  <Copy key={c._key} c={c} note={note} display={display} onKeep={onKeep} />
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
    </details>
  )
}
