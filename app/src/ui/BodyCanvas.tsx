import {useEffect, useImperativeHandle, useRef, useState, type Ref} from 'react'
import {flushSync} from 'react-dom'
import {useNavigate} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {linkAtCaret, loadCanvas, Outdated, retryIn, vocabulary, type CanvasElement, type CanvasOps} from '../lib/canvas-load'
import {focusCanvas, heldBlocks, typeHeld} from '../lib/canvas-focus'
import {findLine} from '../lib/board'
import type {Linker} from '../lib/link-pick'
import {wikilinks, type Block, type Note} from '../lib/model'
import {ANSWERED, answersHeard} from '../lib/online'
import {markDirty, markSaved, recorded, savePoint} from '../lib/saver'
import {editBody} from '../replica/local'
import type {Search} from '../lib/scope'
import {followLinkedLine, lineSelector} from './linked-line'
import {ReplicaNoteDocument} from './NoteDocument'

export type BodyHandle = {focus: () => void; blocks: () => Block[]; show: (blocks: Block[]) => void; selected: () => string[]}
type Props = {note: Note; s: Search; handle: Ref<BodyHandle>; linker: Linker; toTitle: () => void}

const FLUSH_MS = 40
const WORDS = JSON.stringify({'Link to page': 'Link to note', 'No matching pages': 'No matching notes'})

export function BodyCanvas({note, s, handle, linker, toTitle}: Props) {
  const navigate = useNavigate()
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<CanvasElement | null>(null)
  const latest = useRef(note)
  latest.current = note
  const line = useRef(s.line)
  line.current = s.line
  const beforeRemoteUpdate = useRef<ReturnType<typeof followLinkedLine>['beforeRemoteUpdate']>(undefined)
  const applied = useRef({gen: note.gen, rev: note.rev})
  const links = useRef(linker)
  links.current = linker
  const heldBox = useRef<HTMLTextAreaElement>(null)
  const held = useRef('')
  const refused = useRef(false)
  const [holding, setHolding] = useState(false)
  const [state, setState] = useState<{live: boolean; blocked?: string}>({live: false})
  const id = note.id

  const focusEditor = () => focusCanvas(canvas.current)
  const selected = () => {
    const sel = getSelection()
    const r = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null
    if (!r) return []
    return [...host.current!.querySelectorAll('[data-bp-id]')].filter((el) => r.intersectsNode(el)).map((el) => el.getAttribute('data-bp-id')!)
  }
  useImperativeHandle(
    handle,
    () => ({
      focus: () => (canvas.current ? focusEditor() : heldBox.current ? heldBox.current.focus() : !refused.current && setHolding(true)),
      blocks: () => (flush(), structuredClone(canvas.current!.blocks)),
      show: (blocks) => canvas.current?.applyServerBlocks(blocks),
      selected,
    }),
    [],
  )

  const flush = () => {
    if (!canvas.current) return
    canvas.current.flushPendingChanges()
  }

  useEffect(() => {
    let gone = false
    let flushing: ReturnType<typeof setTimeout> | undefined
    let composing = false
    const onOps = (e: Event) => {
      const el = e.currentTarget as CanvasElement
      const {seq} = (e as CustomEvent<CanvasOps>).detail
      const requestId = `local-${seq}`
      if (line.current) {
        line.current = undefined
        navigate({to: '/', search: (prev: Search) => ({...prev, line: undefined}), replace: true})
      }
      const base = structuredClone(el.blocks)
      const upTo = savePoint(id, 'body')
      el.identifyOpsRequest(seq, requestId)
      el.acknowledgeOps(seq, true)
      void recorded(id, editBody(id, base, structuredClone(el.blocks))).then((saved) => {
        markSaved(id, 'body', upTo)
        if (saved) el.applyServerBlocks(saved, {mode: 'own', requestId})
      })
    }
    const onInput = () => {
      markDirty(id, 'body')
      flushing ??= setTimeout(() => {
        flushing = undefined
        const upTo = savePoint(id, 'body')
        flush()
        if (!composing) markSaved(id, 'body', upTo)
      }, FLUSH_MS)
    }
    const onCompose = (e: Event) => {
      composing = e.type === 'compositionstart'
      if (!composing) onInput()
    }
    const live = (to: string | null | undefined): to is string => !!to && !('missing' in links.current.resolve(to))
    const go = (to: string) => navigate({to: '/', search: (prev: Search) => ({...prev, n: to}), ...opensNote})
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<{kind?: string; docId?: string; target?: string}>).detail
      if (d.kind === 'link') return
      e.preventDefault()
      const to = d.docId || d.target
      if (to) go(to)
    }
    const onClick = (e: Event) => {
      const d = (e as CustomEvent<{docId: string | null; target: string | null}>).detail
      const to = d.docId || d.target
      if (live(to)) (e.preventDefault(), go(to))
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
      const to = linkAtCaret(e.currentTarget as CanvasElement)
      if (live(to)) (e.preventDefault(), go(to))
    }
    const keepHeld = () => {
      const text = held.current
      const upTo = savePoint(id, 'body')
      held.current = ''
      if (heldBox.current) heldBox.current.value = ''
      if (!text.trim()) return markSaved(id, 'body', upTo)
      void recorded(id, editBody(id, latest.current.blocks, heldBlocks(text, latest.current.blocks))).then((saved) => {
        markSaved(id, 'body', upTo)
        if (saved) canvas.current?.applyServerBlocks(saved)
      })
    }
    const onHide = () => {
      keepHeld()
      flush()
    }
    const mount = (heard: number) => loadCanvas().then(
      () => {
        if (gone || !host.current) return
        const el = document.createElement('bp-paper-canvas') as CanvasElement
        el.acknowledgedSaves = true
        el.flushKeepsSource = true
        el.blocks = latest.current.blocks
        el.wikilinkSource = (q) => links.current.pick(q)
        el.linkPreviewSource = ({kind, docId, target}) => (kind === 'wikilink' ? links.current.preview(docId || target || '') : null)
        el.wikilinkResolve = (to) => links.current.resolve(to)
        el.setAttribute('editable', 'true')
        el.setAttribute('mention-trigger', 'off')
        el.setAttribute('data-strings', WORDS)
        el.setAttribute('data-vocabulary', vocabulary)
        el.addEventListener('bp-canvas-ops', onOps)
        el.addEventListener('bp-canvas-open-link', onOpen)
        el.addEventListener('bp-canvas-wikilink-click', onClick)
        el.addEventListener('input', onInput)
        el.addEventListener('keydown', onKey)
        el.addEventListener('compositionstart', onCompose)
        el.addEventListener('compositionend', onCompose)
        el.dataset.testid = 'canvas'
        host.current.append(el)
        canvas.current = el
        const typing = !!heldBox.current && document.activeElement === heldBox.current
        flushSync(() => {
          setHolding(false)
          setState({live: true})
        })
        if (typing) focusEditor()
        if (typing && el.contains(document.activeElement)) {
          typeHeld(held.current)
          held.current = ''
        }
        keepHeld()
      },
      (e: Error) => {
        if (gone) return
        setState({live: false, blocked: e.message})
        if (e instanceof Outdated) {
          refused.current = true
          const typing = !!heldBox.current && document.activeElement === heldBox.current
          keepHeld()
          setHolding(false)
          if (typing) toTitle()
          return
        }
        if (answersHeard() > heard) return load()
        addEventListener(ANSWERED, load)
        waiting = setTimeout(load, retryIn(tries++))
      },
    )
    let tries = 0
    let waiting: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      clearTimeout(waiting)
      removeEventListener(ANSWERED, load)
      mount(answersHeard())
    }
    load()
    addEventListener('pagehide', onHide)
    return () => {
      gone = true
      keepHeld()
      clearTimeout(flushing)
      clearTimeout(waiting)
      removeEventListener('pagehide', onHide)
      removeEventListener(ANSWERED, load)
      flush()
      canvas.current?.remove()
      canvas.current = null
    }
  }, [id])

  useEffect(() => {
    if (!s.line || !host.current) return
    const tracker = followLinkedLine(host.current, state.live ? canvas.current : null, s.line, () => line.current, () => latest.current.blocks)
    beforeRemoteUpdate.current = tracker.beforeRemoteUpdate
    return () => {
      beforeRemoteUpdate.current = undefined
      tracker.stop()
    }
  }, [s.line, state.live])

  useEffect(() => {
    const previous = applied.current
    applied.current = {gen: note.gen, rev: note.rev}
    if (previous.gen === note.gen) return
    const el = canvas.current
    if (!note.gen || !el) return
    const afterRemoteUpdate = previous.rev !== note.rev ? beforeRemoteUpdate.current?.() : undefined
    el.applyServerBlocks(note.blocks)
    afterRemoteUpdate?.()
  }, [note.gen, note.rev])

  const spot = findLine(note.blocks, s.line)
  const mark = spot && spot !== 'gone' ? lineSelector(spot) : undefined

  const targets = JSON.stringify(wikilinks(note.blocks).map((t) => [t, linker.resolve(t)]))
  useEffect(() => canvas.current?.refreshWikilinks(), [targets])

  return (
    <div className={`doc-body${state.live ? ' live' : ''}`} ref={host} data-testid="body">
      {spot === 'gone' && (
        <div className="canvas-note" data-testid="line-gone">
          That line has moved or been deleted.
        </div>
      )}
      {mark && <style>{`.doc-body ${mark} { background: var(--c-mark); border-radius: var(--r-s); }`}</style>}
      {state.blocked && <div className="canvas-note">Read only: the editor could not load ({state.blocked}).</div>}
      {holding && (
        <textarea
          ref={heldBox}
          className="held"
          rows={1}
          autoFocus
          aria-label="Body"
          data-testid="held"
          onInput={(e) => {
            held.current = e.currentTarget.value
            markDirty(id, 'body')
          }}
        />
      )}
      <ReplicaNoteDocument blocks={note.blocks} s={s} title={linker.title} version={note} beforeRemoteUpdate={state.live ? undefined : (blocks) => beforeRemoteUpdate.current?.(blocks)} />
    </div>
  )
}
