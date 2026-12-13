import {useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent} from 'react'
import {useLocation, useNavigate} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {layoutNotesMap, mapLabels, readingOrder, ZOOMS, type NotesMap as Layout} from '../lib/map-layout'
import {curve} from '../lib/mini-map'
import type {Search} from '../lib/scope'
import {sizePx} from '../styles/tokens'
import {Icon} from './icons'
import {forText, mapKey} from './keys'
import {useSingleKeys} from './local-prefs'
import {MapCard} from './MapCard'
import {nodeName, zoomWords} from './map-words'
import {clampStep, useGestures, zoomAt, type View} from './map-gestures'
import type {World} from './world'
import {WHY} from './MapEmpty'

type Size = {w: number; h: number}
// `none` is what the map shows while there are no notes; the bar (Notes, and New note when `onNew` is given) stays the
// same element in both states, so focus on it survives the first note arriving.
type Props = {w: World; onLeave: () => void; from?: string; onNew?: (() => void) | null; none?: ReactNode}

const ONE = ZOOMS.indexOf(1)
const MARGIN = 48
const CARD_ROOM = sizePx('w-tip') + 2 * MARGIN
const WIDE = 900
// At phone width the card sits over the bottom of the map (map.css @media 700px); a focused dot must stay above it.
const NARROW = 700
const CARD_TALL = 180
// Up and Down go to the nearest dot that way; Left, Right, Home and End walk the reading order, which reaches every dot.
const ARROWS: Record<string, [number, number]> = {ArrowUp: [0, -1], ArrowDown: [0, 1]}
const WALK: Record<string, (order: string[], i: number) => string | undefined> = {
  ArrowLeft: (o, i) => o[i - 1],
  ArrowRight: (o, i) => o[i + 1],
  Home: (o) => o[0],
  End: (o) => o.at(-1),
}
const kept = new Map<number, View>()

const idOf = (t: EventTarget | null) => (t instanceof Element ? t.closest('[data-id]')?.getAttribute('data-id') : null) ?? null

function fit(map: Layout, size: Size): View {
  const room = size.w > WIDE ? size.w - CARD_ROOM : size.w
  const k = Math.min((room - 2 * MARGIN) / Math.max(map.W, 1), (size.h - 2 * MARGIN) / Math.max(map.H, 1))
  const step = clampStep(Math.min(ONE, ZOOMS.filter((z) => z <= k).length - 1))
  const z = ZOOMS[step]
  return {step, x: (room - map.W * z) / 2, y: (size.h - map.H * z) / 2}
}

function centreOn(map: Layout, size: Size, id: string | undefined, step: number): View | null {
  const n = id ? map.at.get(id) : undefined
  return n ? {step, x: size.w / 2 - n.x * ZOOMS[step], y: size.h / 2 - n.y * ZOOMS[step]} : null
}

function nearest(map: Layout, id: string, [dx, dy]: [number, number]): string | null {
  const from = map.at.get(id)!
  let best: string | null = null
  let score = Infinity
  for (const n of map.nodes) {
    const along = (n.x - from.x) * dx + (n.y - from.y) * dy
    const s = along + 2 * Math.abs((n.x - from.x) * dy - (n.y - from.y) * dx)
    if (along > 0 && s < score) (score = s), (best = n.id)
  }
  return best
}

export function NotesMap({w, onLeave, from, onNew, none}: Props) {
  const navigate = useNavigate()
  const at = useLocation({select: (l) => l.state.__TSR_index})
  const svg = useRef<SVGSVGElement>(null)
  const map = useMemo(() => layoutNotesMap(w.lib, w.links), [w.lib, w.links])
  const order = useMemo(() => readingOrder(map), [map])
  const [size, setSize] = useState<Size | null>(null)
  const [keys] = useSingleKeys()
  const [view, setView] = useState<View | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(from ?? null)
  const [home, setHome] = useState<string | null>(from ?? null)
  const [asked, setAsked] = useState<{fit: boolean} | null>(null)
  const [said, setSaid] = useState('')
  const {onPointerDown, dragged} = useGestures(svg, view, setView)
  const lit = hover ?? focus
  const k = ZOOMS[view?.step ?? ONE]
  const radius = (r: number) => Math.max(r, 4 / k)
  const hollow = none !== undefined && !map.nodes.length
  const back = useRef<HTMLButtonElement>(null)
  const make = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const el = svg.current
    if (!el) return
    const measure = () => setSize({w: el.clientWidth, h: el.clientHeight})
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hollow])
  const empty = !map.nodes.length
  const placedEmpty = useRef(true)
  useLayoutEffect(() => {
    if (size && (!view || placedEmpty.current)) setView(kept.get(at) ?? centreOn(map, size, from, ONE) ?? fit(map, size))
    if (size) placedEmpty.current = empty
  }, [size, empty])
  useEffect(() => void (view && !empty && kept.set(at, view)), [view, at])
  const tabStop = home && map.at.has(home) ? home : (map.nodes[0]?.id ?? null)
  useEffect(() => {
    // Notes can arrive after the map opens (first sync). Only bring focus in if it is still nowhere or already on a dot: never take it from the bar.
    const on = document.activeElement
    const free = !on || on === document.body || !!(on instanceof Element && svg.current?.contains(on))
    const to = focus && map.at.has(focus) ? focus : tabStop
    if (view && to && free) svg.current?.querySelector<SVGGElement>(`[data-id="${CSS.escape(to)}"]`)?.focus({preventScroll: true})
  }, [!view, empty])
  useEffect(() => void (asked && view && setSaid(zoomWords(view.step, asked.fit))), [asked])

  const zoomBy = (d: number) => size && (setView((v) => v && zoomAt(v, v.step + d, {x: size.w / 2, y: size.h / 2})), setAsked({fit: false}))
  const fitAll = () => size && (setView(fit(map, size)), setAsked({fit: true}))
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (forText(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Escape') return void (e.preventDefault(), onLeave())
      const step = mapKey(e)
      if (step === 0) fitAll()
      else if (step) zoomBy(step)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })
  // An empty map opened from nowhere puts focus on its first action. It never takes focus from anywhere else.
  useEffect(() => {
    const on = document.activeElement
    if (hollow && (!on || on === document.body)) (make.current ?? back.current)?.focus()
  }, [])

  const open = (id: string) => navigate({to: '/', search: (prev: Search) => ({...prev, n: id, view: undefined}), ...opensNote})
  const reveal = (id: string) => {
    const n = map.at.get(id)
    if (!n || !size) return
    setView((v) => {
      if (!v) return v
      const x = n.x * ZOOMS[v.step] + v.x
      const y = n.y * ZOOMS[v.step] + v.y
      const below = size.w <= NARROW ? Math.max(cardTall(), CARD_TALL) + MARGIN : MARGIN
      const inside = x > MARGIN && x < size.w - MARGIN && y > MARGIN && y < size.h - below
      if (inside) return v
      const c = centreOn(map, size, id, v.step)
      return c && {...c, y: c.y + (MARGIN - below) / 2}
    })
  }
  const onKey = (e: KeyboardEvent) => {
    const id = idOf(e.target)
    if (!id) return
    if (e.key === 'Enter' || e.key === ' ') return (e.preventDefault(), open(id))
    const next = WALK[e.key] ? WALK[e.key](order, order.indexOf(id)) : ARROWS[e.key] && nearest(map, id, ARROWS[e.key])
    if (WALK[e.key] || ARROWS[e.key]) e.preventDefault()
    if (next) svg.current?.querySelector<SVGGElement>(`[data-id="${CSS.escape(next)}"]`)?.focus({preventScroll: true})
  }
  const cardTall = () => svg.current?.parentElement?.querySelector<HTMLElement>('.map-card')?.offsetHeight ?? 0
  const onFocus = (e: SyntheticEvent) => {
    const id = idOf(e.target)
    setFocus(id)
    // The last thing you did wins: a keyboard move takes the card and ring from wherever the pointer happens to rest.
    setHover(null)
    if (id) (setHome(id), reveal(id))
  }

  const areas = useMemo(
    () => map.areas.map((a) => <rect key={a.id} className="mp-area" x={a.x} y={a.y} width={a.w} height={a.h} rx={22} style={{fill: w.shelf.colour(a.notebook), stroke: w.shelf.colour(a.notebook)}} />),
    [map, w.shelf],
  )
  const edgeD = (a: string, b: string) => {
    const p = map.at.get(a)!
    const q = map.at.get(b)!
    return curve(p, q, radius(p.r) + 1 / k, radius(q.r) + 2 / k)
  }
  const edges = useMemo(() => map.edges.map(([a, b]) => <path key={`${a}>${b}`} className="mp-edge" d={edgeD(a, b)} markerEnd="url(#mp-arrow)" />), [map, k])
  const nodes = useMemo(
    () =>
      map.nodes.map((n) => (
        <g key={n.id} className="mp-node" data-id={n.id} transform={`translate(${n.x} ${n.y})`} role="button" tabIndex={n.id === tabStop ? 0 : -1} aria-label={nodeName(w, n.id)} data-testid="map-node">
          <circle r={radius(n.r)} style={{fill: w.shelf.colour(n.area || null)}} />
        </g>
      )),
    [map, k, w.shelf, w.links, tabStop],
  )
  const litEdges = useMemo(() => (lit ? map.edges.filter(([a, b]) => a === lit || b === lit) : []), [map, lit])
  const labels = useMemo(() => mapLabels(map, k, lit ? [lit] : []), [map, k, lit])
  const shown = view && size ? labels.filter((b) => b.x + b.w + view.x > 0 && b.x + view.x < size.w && b.y + b.h + view.y > 0 && b.y + view.y < size.h) : []
  const litNode = lit ? map.at.get(lit) : undefined
  const litNote = lit ? w.links.byId.get(lit) : undefined
  const arrow = (id: string) => (
    <marker id={id} className="mp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth={8 / k} markerHeight={8 / k} orient="auto">
      <path d="M0 .5 7.5 4 0 7.5z" />
    </marker>
  )

  // Rendered at the same place in both returns below, so React keeps these buttons, and focus on them, across 0 → N notes.
  const leave = (
    <button ref={back} className="btn" onClick={onLeave} aria-keyshortcuts="Escape" data-testid="map-leave">
      <Icon name="back" />
      Notes <kbd aria-hidden>Esc</kbd>
    </button>
  )
  const newNote = onNew && (
    <button ref={make} className="btn map-new" onClick={onNew} aria-keyshortcuts={keys ? 'N' : undefined} aria-describedby={hollow ? WHY : undefined} data-testid="map-new">
      <Icon name="plus" />
      <span className="map-new-t">New note</span>
      {keys && <kbd aria-hidden="true">N</kbd>}
    </button>
  )
  if (hollow)
    return (
      <section className="map" aria-label="Map" data-testid="map">
        <div className="bar map-bar">
          {leave}
          <b>Map</b>
          {newNote}
        </div>
        {none}
      </section>
    )

  return (
    <section className="map" aria-label="Map" data-testid="map">
      <div className="bar map-bar">
        {leave}
        <b>Map</b>
        {newNote}
        <span className="muted map-stat">
          {map.nodes.length} notes · {map.areas.length} notebooks · {w.links.total} links
        </span>
        <div className="map-zoom">
          <button className="icon-btn" onClick={() => zoomBy(-1)} aria-label="Zoom out" aria-disabled={view?.step === 0} data-testid="map-zoom-out">
            −
          </button>
          <span className="pct" data-testid="map-zoom">
            {Math.round(k * 100)}%
          </span>
          <button className="icon-btn" onClick={() => zoomBy(1)} aria-label="Zoom in" aria-disabled={view?.step === ZOOMS.length - 1} data-testid="map-zoom-in">
            +
          </button>
          <button className="btn" onClick={fitAll} aria-label="Fit all notes" data-testid="map-fit">
            Fit
          </button>
          <span className="heard" role="status" data-testid="map-said">
            {said}
          </span>
        </div>
      </div>
      <svg
        ref={svg}
        className={`map-svg${lit ? ' lit' : ''}`}
        role="group"
        aria-label="All notes by notebook"
        aria-describedby="map-keys"
        onPointerDown={onPointerDown}
        onPointerOver={(e) => setHover(idOf(e.target))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => idOf(e.target) && !dragged() && open(idOf(e.target)!)}
        onKeyDown={onKey}
        onFocus={onFocus}
        onBlur={() => setFocus(null)}
      >
        <defs>
          {arrow('mp-arrow')}
          {arrow('mp-arrow-on')}
        </defs>
        {view && (
          <>
            <g transform={`translate(${view.x} ${view.y}) scale(${k})`}>
              {areas}
              <g className="mp-edges">{edges}</g>
              {nodes}
              {litNode && (
                <g className="mp-lit">
                  {litEdges.map(([a, b]) => (
                    <path key={`${a}>${b}`} className="mp-edge on" d={edgeD(a, b)} markerEnd="url(#mp-arrow-on)" />
                  ))}
                  <circle className="mp-ring" cx={litNode.x} cy={litNode.y} r={radius(litNode.r) + 3 / k} />
                </g>
              )}
            </g>
            <g className="mp-labels" transform={`translate(${view.x} ${view.y})`} aria-hidden="true">
              {shown.map((b) =>
                b.area ? (
                  <g key={b.id} className="mp-area-t">
                    <circle cx={b.x + 5} cy={b.y + b.h / 2} r={4} style={{fill: w.shelf.colour(b.id.slice(5) || null)}} />
                    <text x={b.x + 14} y={b.y + b.h - 4}>
                      {b.text}
                    </text>
                  </g>
                ) : (
                  <text key={b.id} className={`mp-label${b.id === lit ? ' on' : ''}`} x={b.x + b.w / 2} y={b.y + b.h - 4}>
                    {b.text}
                  </text>
                ),
              )}
            </g>
          </>
        )}
      </svg>
      {litNote && <MapCard w={w} note={litNote} />}
      <div className="map-hint" id="map-keys">Scroll or pinch to zoom · drag to pan · arrows move · Enter opens · Home and End go to the first and last note</div>
    </section>
  )
}
