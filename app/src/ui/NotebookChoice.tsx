import {useEffect, useRef, useState} from 'react'
import type {Note} from '../lib/model'
import {lockedIn} from '../replica/malformed'
import {hear, heardRegion} from './heard'
import type {World} from './world'

export type MoveWrite = (from: string | null, to: string) => Promise<number | undefined>

// `at` is the last move this device confirmed. Until the note is drawn again, the note shown is older than that.
// `sent` is the last pick written; `landed` is the note's gen once it was stored, or undefined if it was not.
// Only a change from elsewhere raises gen, so a note drawn with a higher gen is newer than that move, even if it shows a notebook passed over.
// `quiet` runs until the picks have paused for BURST_MS.
type Run = {busy: boolean; want?: string; passed: Set<string | null>; at?: string; sent?: string; landed?: number; quiet?: ReturnType<typeof setTimeout>}

export const BURST_MS = 300

// A closed select changes on every arrow key or typed letter, so a keyboard pass through the list is many picks.
// The first pick of a burst is written at once; the rest wait until the burst pauses, then only the newest is written.
// One move is written at a time, and the note's new place is said once, after the last write has landed.
export function NotebookChoice({w, note, write}: {w: World; note: Note; write: MoveWrite}) {
  const {shelf} = w
  const at = note.notebook
  const gen = note.gen
  const [want, setWant] = useState<string>()
  const [said, setSaid] = useState<{n: number; text: string}>()
  const run = useRef<Run>({busy: false, passed: new Set()})
  const alive = useRef(true)
  const live = useRef({at, gen, write})
  live.current = {at, gen, write}
  const name = (id: string) => shelf.path(id).join(' › ')
  const options = shelf.roots.flatMap((nb) => [nb, ...shelf.children(nb.id)])
  const shown = want ?? at
  const placed = !!at && shelf.byId.has(at)

  useEffect(() => {
    alive.current = true
    heardRegion()
    return () => {
      alive.current = false
      const r = run.current
      if (!r.quiet) return
      clearTimeout(r.quiet)
      r.quiet = undefined
      drive()
    }
  }, [])

  const settle = () => {
    run.current = {busy: false, passed: new Set()}
    setWant(undefined)
  }

  const newer = (r: Run) => r.landed !== undefined && live.current.gen > r.landed

  useEffect(() => {
    const r = run.current
    if (!r.passed.has(at) || newer(r)) r.at = undefined
    if (!r.busy && !r.quiet && r.want !== undefined && (at === r.want || !r.passed.has(at) || newer(r))) settle()
  }, [at, gen])

  function drive(lead = false) {
    const r = run.current
    if (r.busy || r.want === undefined || (r.quiet && !lead)) return
    if (r.want !== r.sent) return void send(r, r.want)
    if (!alive.current) return
    const to = r.sent
    if (r.landed === undefined) {
      settle()
      return hear(`Couldn’t confirm the move to ${name(to)}.`)
    }
    if (newer(r) && live.current.at !== to) return settle()
    if (live.current.at === to) settle()
    setSaid((x) => ({n: (x?.n ?? 0) + 1, text: `Moved to ${name(to)}.`}))
  }

  async function send(r: Run, to: string) {
    r.busy = true
    r.sent = to
    r.landed = await live.current.write(r.at ?? live.current.at, to).catch(() => undefined)
    if (r.landed !== undefined) r.passed.add((r.at = to))
    r.busy = false
    drive()
  }

  const pick = (to: string) => {
    const r = run.current
    if (to === shown || !shelf.byId.has(to)) return
    if (r.want === undefined) r.passed = new Set([at])
    r.want = to
    setWant(to)
    const lead = !r.quiet
    clearTimeout(r.quiet)
    r.quiet = setTimeout(() => {
      r.quiet = undefined
      drive()
    }, BURST_MS)
    drive(lead)
  }

  return (
    <>
      <label className="nbchip pick" title="Move to notebook">
        <span className="dot" style={{background: shelf.colour(shown)}} />
        <select value={shown ?? ''} disabled={lockedIn(note, 'notebook')} onChange={(e) => pick(e.target.value)} aria-label="Notebook" data-testid="notebook-pick">
          {!placed && <option value={at ?? ''}>No notebook</option>}
          {options.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {name(nb.id)}
            </option>
          ))}
        </select>
      </label>
      <span className="heard" role="status" data-testid="notebook-said">
        {said && <span key={said.n}>{said.text}</span>}
      </span>
    </>
  )
}
