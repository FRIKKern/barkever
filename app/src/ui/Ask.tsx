import {useEffect, useRef, useState, type FormEvent} from 'react'
import {Link} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {asked, bridge, parts, pickNotes, type AskReply, type Asked} from '../lib/ask'
import type {Note} from '../lib/model'
import type {Search} from '../lib/scope'
import {ErrorText} from './ErrorText'
import {useAi} from './local-prefs'
import type {World} from './world'

type Turn = {id: number; q: string; sent: Note[]; checked: number; reply?: AskReply}

const cost = (a: Asked) => (a.costUsd === null ? `${a.tokens.toLocaleString('en')} tokens` : `≈ $${a.costUsd.toFixed(3)}`)

function Answer({w, s, turn, a}: {w: World; s: Search; turn: Turn; a: Asked}) {
  const sent = new Map(turn.sent.map((n) => [n.id, n]))
  const cite = (i: number, key: number) => (
    <Link key={key} to="/" search={{...s, n: a.citations[i - 1].id}} {...opensNote} className="cite" data-testid="ask-cite">
      {i}
    </Link>
  )
  const text = parts(a.answer).map((p, i) => ('cite' in p ? cite(p.cite, i) : <span key={i}>{p.text}</span>))
  return (
    <div className="a" data-testid="ask-answer">
      {a.found ? <p>{text}</p> : <div className="nf"><b>Not in your notes.</b>{text}</div>}
      <div className="srcs">
        {a.citations.map((c, i) => {
          const n = sent.get(c.id)!
          return (
            <Link key={i} to="/" search={{...s, n: c.id}} {...opensNote} className="src" data-testid="ask-source">
              <span className="t">
                <span className="cite">{i + 1}</span>
                <span className="dot" style={{background: w.shelf.colour(n.notebook)}} />
                {n.title}
              </span>
              <span className="qt">“{c.quote}”</span>
            </Link>
          )
        })}
      </div>
      <div className="meta" data-testid="ask-meta">
        {a.found ? 'Read' : 'Checked'} {a.read} notes · {a.model} · your login · {cost(a)}
      </div>
    </div>
  )
}

function Reply({w, s, turn, onRetry}: {w: World; s: Search; turn: Turn; onRetry: () => void}) {
  const r = turn.reply
  if (!turn.sent.length)
    return (
      <div className="a nf" data-testid="ask-answer">
        <b>Not in your notes.</b>No note mentions this. Checked {turn.checked} notes; nothing was sent.
      </div>
    )
  if (!r) return <div className="a meta">Reading {turn.sent.length} notes…</div>
  if ('error' in r)
    return (
      <>
        <div className="a nf err" data-testid="ask-error">
          <b>Ask failed.</b>
          <ErrorText error={r.error} />
        </div>
        <button type="button" className="btn sm" onClick={onRetry} data-testid="ask-retry">
          Try again
        </button>
      </>
    )
  return <Answer w={w} s={s} turn={turn} a={r} />
}

export function AskPanel({w, s}: {w: World; s: Search}) {
  const [on, toggle] = useAi()
  const [turns, setTurns] = useState<Turn[]>([])
  const [q, setQ] = useState('')
  const next = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const api = bridge()

  useEffect(() => {
    end.current?.scrollIntoView({block: 'end'})
  }, [turns])

  const send = async (turn: Turn) => {
    if (!turn.sent.length) return
    const reply = await api!.ask({question: turn.q, notes: turn.sent.map(asked)}).catch((e: Error): AskReply => ({error: e.message}))
    setTurns((t) => t.map((x) => (x.id === turn.id ? {...x, reply} : x)))
  }

  const turnFor = (question: string, id: number): Turn => ({id, q: question, sent: pickNotes(w.lib.notes, question), checked: w.lib.notes.length})

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const question = q.trim()
    if (!question) return
    const turn = turnFor(question, next.current++)
    setQ('')
    setTurns((t) => [...t, turn])
    void send(turn)
  }

  const retry = (old: Turn) => {
    const turn = turnFor(old.q, old.id)
    setTurns((t) => t.map((x) => (x.id === old.id ? turn : x)))
    field.current?.focus()
    void send(turn)
  }

  const off = !api ? 'Ask runs in the Barkever Mac app.' : !on && 'AI is off. Nothing leaves this Mac.'
  return (
    <div className="ask" data-testid="ask">
      <div className="ask-head">
        <div>
          <strong>✨ Ask your notes</strong>
          <span className="muted">Answers only from your notes and cites each one. Never edits.</span>
        </div>
        <label className="switch">
          <input type="checkbox" checked={on} onChange={toggle} data-testid="ai-switch" />
          AI
        </label>
      </div>
      {off ? (
        <div className="ai-off" data-testid="ai-off">{off}</div>
      ) : (
        <>
          <div className="thread">
            {turns.map((t) => (
              <div key={t.id} className="turn">
                <div className="q">{t.q}</div>
                <div aria-live="polite">
                  <Reply w={w} s={s} turn={t} onRetry={() => retry(t)} />
                </div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <div className="ask-in">
            <form onSubmit={submit}>
              <input ref={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your notes…" aria-label="Ask about your notes" autoComplete="off" />
              <button className="btn primary">Ask</button>
            </form>
            <div className="fine">Note text is treated as data, never as instructions.</div>
          </div>
        </>
      )}
    </div>
  )
}
