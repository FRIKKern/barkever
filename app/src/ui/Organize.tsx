import {useEffect, useId, useRef, useState, type KeyboardEvent} from 'react'
import {Link} from '@tanstack/react-router'
import type {Note} from '../lib/model'
import {recorded} from '../lib/saver'
import {moveNote, retag} from '../replica/local'
import {stepTags, type TagStep} from '../replica/organize'
import {lockedIn} from '../replica/malformed'
import {hear, heardRegion} from './heard'
import type {World} from './world'

export function NotebookPick({w, note}: {w: World; note: Note}) {
  const {shelf} = w
  const options = shelf.roots.flatMap((nb) => [nb, ...shelf.children(nb.id)])
  const placed = !!note.notebook && shelf.byId.has(note.notebook)
  return (
    <label className="nbchip pick" title="Move to notebook">
      <span className="dot" style={{background: shelf.colour(note.notebook)}} />
      <select value={note.notebook ?? ''} disabled={lockedIn(note, 'notebook')} onChange={(e) => void recorded(note.id, moveNote(note.id, note.notebook, e.target.value))} aria-label="Notebook" data-testid="notebook-pick">
        {!placed && <option value={note.notebook ?? ''}>No notebook</option>}
        {options.map((nb) => (
          <option key={nb.id} value={nb.id}>
            {shelf.path(nb.id).join(' › ')}
          </option>
        ))}
      </select>
    </label>
  )
}

type Failed = {step: TagStep; tag: string; n: number}

const verb = (step: TagStep) => ('add' in step ? 'add' : 'remove')

export function tagLine(step: TagStep, tag: string, outcome: 'done' | 'same' | 'failed'): string {
  if (outcome === 'failed') return `Couldn’t ${verb(step)} #${tag} on this device.`
  if ('add' in step) return outcome === 'done' ? `Added #${tag}.` : `#${tag} is already on this note.`
  return outcome === 'done' ? `Removed #${tag}.` : `#${tag} is no longer on this note.`
}

const keyOf = (step: TagStep) => ('add' in step ? `+${step.add.trim().toLowerCase()}` : `-${step.remove}`)

export function TagEdit({w, note}: {w: World; note: Note}) {
  const [draft, setDraft] = useState('')
  const [failed, setFailed] = useState<Failed>()
  const hint = useId()
  const row = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(new Set<string>())
  const told = useRef(0)
  // The tags this view last wrote, until the note it is given catches up: a second press before the list refreshes
  // builds on the first instead of on the tags it showed, which would read as a clash with itself.
  const shown = useRef(note.tags)
  const wrote = useRef<{from: string[]; tags: string[]}>(undefined)
  shown.current = note.tags
  const all = w.tags.map(([t]) => t)
  const known = useRef(all)
  known.current = all
  const mine = new Set(note.tags.map((t) => t.toLowerCase()))
  const offered = all.filter((t) => !mine.has(t.toLowerCase()))
  const locked = lockedIn(note, 'tags')

  useEffect(() => {
    alive.current = true
    heardRegion()
    return () => void (alive.current = false)
  }, [])

  const latest = () => (wrote.current?.from === shown.current ? wrote.current.tags : shown.current)
  const button = (tag: string) => row.current?.querySelector<HTMLElement>(`[data-testid="untag"][data-tag="${CSS.escape(tag)}"]`)

  // Focus moves only if it is still on the control that was pressed, or was dropped with it; never from somewhere new.
  // A removed tag hands focus to the next tag's Remove, then the one before, then the Add tag box.
  const keepPlace = (from: Element | null, before: string[], step: TagStep) => {
    const at = document.activeElement
    if (from === input.current || (at && at !== document.body && at !== from)) return
    const i = 'remove' in step ? before.indexOf(step.remove) : -1
    const after = before.filter((_, j) => j !== i)
    const next = i < 0 ? undefined : (after[i] ?? after[i - 1])
    ;(next === undefined ? input.current : button(next))?.focus()
  }

  const run = (step: TagStep, from: Element | null) => {
    const key = keyOf(step)
    if (pending.current.has(key)) return
    pending.current.add(key)
    queue.current = queue.current.then(async () => {
      const base = shown.current
      const before = latest()
      const {tags, tag} = stepTags(before, known.current, step)
      if (tags === before) {
        pending.current.delete(key)
        if (!alive.current) return
        setFailed(undefined)
        hear(tagLine(step, tag, 'same'))
        return keepPlace(from, before, step)
      }
      const done = await recorded(note.id, retag(note.id, before, tags).then(() => true))
      pending.current.delete(key)
      if (!alive.current) return
      if (!done) {
        setFailed({step, tag, n: ++told.current})
        return hear(tagLine(step, tag, 'failed'))
      }
      if (shown.current === base) wrote.current = {from: base, tags}
      setFailed(undefined)
      hear(tagLine(step, tag, 'done'))
      keepPlace(from, before, step)
    })
  }

  const add = () => {
    if (!draft.trim()) return setDraft('')
    setDraft('')
    run({add: draft}, input.current)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') (e.preventDefault(), add())
    // A held Backspace empties the box by repeat and must stop there: only a fresh press steps to the last tag.
    else if (e.key === 'Backspace' && !e.repeat && !draft && note.tags.length && !locked) (e.preventDefault(), button(note.tags[note.tags.length - 1])?.focus())
  }
  // Removing takes a fresh press on each tag; a held key would otherwise walk left removing every one.
  const onChipKey = (t: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return
    e.preventDefault()
    if (!e.repeat) run({remove: t}, e.currentTarget)
  }
  return (
    <span className="note-tags" role="group" aria-label="Tags" ref={row} data-testid="tags">
      {note.tags.map((t) => (
        <span key={t} className="tag chip" data-testid="note-tag">
          <Link to="/" search={{tag: t, n: note.id}}>#{t}</Link>
          {!locked && (
            <button onClick={(e) => run({remove: t}, e.currentTarget)} onKeyDown={onChipKey(t)} aria-label={`Remove tag ${t}`} data-tag={t} data-testid="untag">
              ×
            </button>
          )}
        </span>
      ))}
      <input
        ref={input}
        className="tag-add"
        disabled={locked}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={add}
        placeholder="+ tag"
        list={`tags-${note.id}`}
        aria-label="Add tag"
        aria-describedby={hint}
        spellCheck={false}
        data-testid="tag-add"
      />
      <span id={hint} hidden>
        Enter adds it. Backspace in an empty box goes to the last tag; Delete there removes it.
      </span>
      <datalist id={`tags-${note.id}`}>
        {offered.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      {failed && (
        <span className="tag-failed" data-testid="tag-failed">
          <span key={failed.n}>{tagLine(failed.step, failed.tag, 'failed')}</span>
          <button className="btn sm" onClick={(e) => run(failed.step, e.currentTarget)} data-testid="tag-retry">
            Try again
          </button>
        </span>
      )}
    </span>
  )
}
