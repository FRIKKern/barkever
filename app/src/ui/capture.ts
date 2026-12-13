import {useEffect, useRef} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {useNavigate, useRouter} from '@tanstack/react-router'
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

// The view and scope the person is on: the path, and the map/tasks/trash view, notebook and tag in the search. Read from
// the URL itself, so a move that is still loading (M, a notebook in the sidebar) already counts.
const route = ({pathname, search}: {pathname: string; search: string}) => {
  const q = new URLSearchParams(search)
  return JSON.stringify([pathname, q.get('view'), q.get('nb'), q.get('tag')])
}

export function useCapture(w: World, s: Search, on: Made, io: Io = {createNote, refresh}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const router = useRouter()
  const making = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => void (live.current = false)
  }, [])
  const spot = landing(s, w.shelf)
  if (!spot) return null
  const heard: Made = {done: (...a) => void (live.current && on.done(...a)), fail: (...a) => void (live.current && on.fail(...a))}
  return () => {
    if (making.current) return
    const id = `note-${crypto.randomUUID()}`
    const write = once(() => io.createNote({id, notebook: spot.notebook, tags: spot.tags, blockId: `${id}-p0`}))
    attempt(() => {
      making.current = true
      const from = document.activeElement
      const at = route(router.history.location)
      // If the person moved to another view or scope while the note was being made (M for the map, a notebook, a tag),
      // the note is still made and listed, but opening it would pull them back out of where they went.
      const here = () => live.current && stayed(from) && route(router.history.location) === at
      return write()
        .then(() => io.refresh(qc, [id]))
        .then(() => (here() ? navigate({to: '/', search: {...spot.search, n: id}}) : undefined))
        .finally(() => (making.current = false))
    }, heard)()
  }
}
