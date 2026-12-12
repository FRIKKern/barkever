import {useEffect, useRef, useState} from 'react'
import type {Note} from '../lib/model'
import {lockedIn} from '../replica/malformed'
import {hear, heardRegion} from './heard'
import type {World} from './world'

export type MoveWrite = (from: string | null, to: string) => Promise<true | undefined>

// `at` is the last move this device confirmed. Until the note is drawn again, the note shown is older than that.
type Run = {busy: boolean; want?: string; passed: Set<string | null>; at?: string}

// A closed select changes on every arrow key or typed letter, so a keyboard pass through the list is many picks.
// One move is written at a time and the newest pick follows it; picks in between are never written.
export function NotebookChoice({w, note, write}: {w: World; note: Note; write: MoveWrite}) {
  const {shelf} = w
  const at = note.notebook
  const [want, setWant] = useState<string>()
  const [said, setSaid] = useState<{n: number; text: string}>()
  const run = useRef<Run>({busy: false, passed: new Set()})
  const alive = useRef(true)
  const live = useRef({at, write})
  live.current = {at, write}
  const name = (id: string) => shelf.path(id).join(' › ')
  const options = shelf.roots.flatMap((nb) => [nb, ...shelf.children(nb.id)])
  const shown = want ?? at
  const placed = !!at && shelf.byId.has(at)

  useEffect(() => {
    alive.current = true
    heardRegion()
    return () => void (alive.current = false)
  }, [])

  const settle = () => {
    run.current = {busy: false, passed: new Set()}
    setWant(undefined)
  }

  useEffect(() => {
    const r = run.current
    if (!r.passed.has(at)) r.at = undefined
    if (!r.busy && r.want !== undefined && (at === r.want || !r.passed.has(at))) settle()
  }, [at])

  async function follow() {
    const r = run.current
    r.busy = true
    let to: string
    let ok: true | undefined
    do {
      to = r.want!
      ok = await live.current.write(r.at ?? live.current.at, to).catch(() => undefined)
      if (ok) r.passed.add((r.at = to))
    } while (r.want !== to)
    r.busy = false
    if (!alive.current) return
    if (!ok) {
      settle()
      return hear(`Couldn’t confirm the move to ${name(to)}.`)
    }
    if (live.current.at === to) settle()
    setSaid((x) => ({n: (x?.n ?? 0) + 1, text: `Moved to ${name(to)}.`}))
  }

  const pick = (to: string) => {
    const r = run.current
    if (to === shown || !shelf.byId.has(to)) return
    if (r.want === undefined) r.passed = new Set([at])
    r.want = to
    setWant(to)
    if (!r.busy) void follow()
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
