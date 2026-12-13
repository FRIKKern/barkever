import {useEffect, useRef} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {useNavigate, useRouter} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {refresh} from '../lib/library'
import {recorded} from '../lib/saver'
import {today, type Day} from '../lib/today'
import {makeDay} from '../replica/local'
import {textComing} from './keys'
import {attempt, type Io, type Made} from './made'
import type {World} from './world'

export function madeDay(day: Day, there: boolean, make: (day: Day) => Promise<void> = makeDay): Promise<void> {
  let cause: unknown
  const write = make(day).then(
    () => true,
    (e: unknown) => {
      cause = e
      throw e
    },
  )
  return recorded(day.id, write).then((done) => {
    if (!done && !there) throw new Error(`the note for ${day.id} could not be written`, {cause})
  })
}

// The write can take a while. If the reader put focus somewhere else meanwhile (typing in search, say), or went to
// another view or scope (M for the map, a notebook, a tag), the note is still made and listed but does not open:
// opening it would pull them out of where they went and wipe what they typed. The same rule as New note.
const stayed = (from: Element | null) => {
  const now = document.activeElement
  return !now || now === document.body || now === from
}

// The path, and the map/tasks/trash view, notebook and tag in the search, read from the URL itself so a move that is
// still loading already counts.
const route = ({pathname, search}: {pathname: string; search: string}) => {
  const q = new URLSearchParams(search)
  return JSON.stringify([pathname, q.get('view'), q.get('nb'), q.get('tag')])
}

export function useToday(w: World, onOpen: (id: string) => void, on: Made, io: Pick<Io, 'makeDay' | 'refresh' | 'now'> = {makeDay, refresh, now: () => new Date()}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const router = useRouter()
  const seen = useRef(w)
  // `newest` numbers each try as it starts; only the newest may open its day, so a try begun before midnight that
  // lands after one begun after it cannot open yesterday over today. `flying` counts tries still writing: T or Try again
  // pressed while one is in flight starts nothing, so two quick presses open the note once. With that, only one try is
  // ever writing and `newest` is a backstop: it matters only if a second writer is ever let in.
  const newest = useRef(0)
  const flying = useRef(0)
  useEffect(() => void (seen.current = w))
  if (!today(io.now(), w.shelf)) return null
  // One try at a time, for T and Try again alike, as with New note: Try again while a day is still being written does
  // nothing and its notice stays, so it works once that write has answered. Two writes at once let an older try fail
  // after a newer one opened today's note, and its notice then said today's note could not be opened over the open note.
  const heard: Made = {done: on.done, fail: (e, retry, n) => on.fail(e, () => void (flying.current === 0 && retry()), n)}
  // The day is worked out again on every try. Try again after midnight opens the new day, as T would then, and so
  // matches the notice, which says today's note; keeping the first day would open yesterday under that word.
  return () => {
    if (flying.current > 0) return
    attempt(() => {
      const day = today(io.now(), seen.current.shelf)
      if (!day) return Promise.reject(new Error('there is no notebook for today’s note'))
      const mine = ++newest.current
      flying.current++
      const from = document.activeElement
      const at = route(router.history.location)
      const latest = () => mine === newest.current
      const here = () => latest() && stayed(from) && route(router.history.location) === at
      const landed = textComing(day.id)
      let opened = false
      return madeDay(day, seen.current.links.byId.has(day.id), io.makeDay)
        .then(() => io.refresh(qc, [day.id]))
        .then(() => (here() ? navigate({to: '/', search: {n: day.id}, ...opensNote}).then(() => latest() && stayed(from) && ((opened = true), onOpen(day.id))) : undefined))
        .finally(() => (flying.current--, landed(opened)))
    }, heard)()
  }
}
