import {useEffect, useRef} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {useNavigate} from '@tanstack/react-router'
import {refresh} from '../lib/library'
import {landing, type Search} from '../lib/scope'
import {createNote} from '../replica/local'
import {attempt, once, type Made} from './made'
import type {World} from './world'

type Io = {createNote: typeof createNote; refresh: typeof refresh}

const stayed = (from: Element | null) => {
  const now = document.activeElement
  return !now || now === document.body || now === from
}

export function useCapture(w: World, s: Search, on: Made, io: Io = {createNote, refresh}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const making = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => void (live.current = false)
  }, [])
  const spot = landing(s, w.shelf)
  if (!spot) return null
  // One create at a time, for New note and Try again alike: Try again while a note is still being made does nothing, and
  // its notice stays, so it works once that note has landed. With only one try ever in flight, the try that set `making`
  // is the one that clears it, and the same note is never written twice at once.
  const heard: Made = {
    done: (...a) => void (live.current && on.done(...a)),
    fail: (e, retry, ...a) => void (live.current && on.fail(e, () => void (!making.current && retry()), ...a)),
  }
  return () => {
    if (making.current) return
    const id = `note-${crypto.randomUUID()}`
    const write = once(() => io.createNote({id, notebook: spot.notebook, tags: spot.tags, blockId: `${id}-p0`}))
    attempt(() => {
      making.current = true
      const from = document.activeElement
      return write()
        .then(() => io.refresh(qc, [id]))
        .then(() => (live.current && stayed(from) ? navigate({to: '/', search: {...spot.search, n: id}}) : undefined))
        .finally(() => (making.current = false))
    }, heard)()
  }
}
