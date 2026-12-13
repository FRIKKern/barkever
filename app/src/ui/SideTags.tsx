import {useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent} from 'react'
import {Link} from '@tanstack/react-router'
import {sameTag, type Search} from '../lib/scope'
import {ringFocus} from './focus-ring'

const TOP_TAGS = 8

type Props = {tags: [string, number][]; s: Search; onPick: () => void}

const counted = (n: number) => `${n} note${n === 1 ? '' : 's'}`

export function SideTags({tags, s, onPick}: Props) {
  const [all, setAll] = useState(false)
  const head = useId()
  const box = useRef<HTMLDivElement>(null)
  const held = useRef<{tag: string; at: number} | null>(null)
  const reveal = useRef<string | null>(null)
  const on = !s.q && s.tag
  const shown = all ? tags : tags.filter(([t], i) => i < TOP_TAGS || (on && sameTag(t, on)))
  const hidden = tags.length - shown.length
  const more = hidden > 0 || all

  useLayoutEffect(() => {
    const links = [...(box.current?.querySelectorAll<HTMLElement>('a[data-tag]') ?? [])]
    const to = (tag: string | null) => links.find((a) => a.dataset.tag === tag)
    if (reveal.current) to(reveal.current)?.focus()
    reveal.current = null
    const was = held.current
    const lost = !document.activeElement || document.activeElement === document.body
    if (!was || !lost || to(was.tag)) return
    held.current = null
    const next = links[Math.min(was.at, links.length - 1)] ?? box.current?.querySelector<HTMLElement>('button')
    if (next) ringFocus(next)
  })

  if (!tags.length) return null

  const toggle = () => {
    if (!all) reveal.current = tags.find(([t]) => !shown.some(([x]) => x === t))?.[0] ?? null
    setAll(!all)
  }
  const noRepeat = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.repeat) e.preventDefault()
  }
  const away = (e: FocusEvent) => {
    const from = e.target
    if (box.current?.contains(e.relatedTarget as Node | null)) return
    queueMicrotask(() => {
      if (from.isConnected && document.activeElement !== from) held.current = null
    })
  }
  return (
    <>
      <div className="side-h" id={head}>Tags</div>
      <div className="tags" role="group" aria-labelledby={head} ref={box} onKeyDown={noRepeat} onBlur={away}>
        {shown.map(([t, n], i) => {
          const current = !!on && sameTag(t, on)
          return (
            <Link
              key={t}
              to="/"
              search={{tag: t}}
              onClick={onPick}
              onFocus={() => (held.current = {tag: t, at: i})}
              className={`tag${current ? ' on' : ''}`}
              aria-current={current ? 'page' : undefined}
              aria-label={`#${t}, ${counted(n)}`}
              data-tag={t}
              data-testid="side-tag"
            >
              #{t}
            </Link>
          )
        })}
        {more && (
          <button className="tag more-tags" onClick={toggle} onFocus={() => (held.current = null)} aria-expanded={all} data-testid="side-tags-more">
            {all ? 'Fewer' : `+${hidden} more`}
          </button>
        )}
      </div>
    </>
  )
}
