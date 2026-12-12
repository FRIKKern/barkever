import {useEffect, useRef} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import {useNavigate} from '@tanstack/react-router'
import {refresh} from '../lib/library'
import {recorded} from '../lib/saver'
import {today, type Day} from '../lib/today'
import {makeDay} from '../replica/local'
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

// The write can take a while. If the reader put focus somewhere else meanwhile (typing in search, say), the note
// still opens but focus stays where they put it.
const stayed = (from: Element | null) => {
  const now = document.activeElement
  return !now || now === document.body || now === from
}

export function useToday(w: World, onOpen: (id: string) => void, on: Made, io: Pick<Io, 'makeDay' | 'refresh' | 'now'> = {makeDay, refresh, now: () => new Date()}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const seen = useRef(w)
  useEffect(() => void (seen.current = w))
  if (!today(io.now(), w.shelf)) return null
  // The day is worked out again on every try. Try again after midnight opens the new day, as T would then, and so
  // matches the notice, which says today's note; keeping the first day would open yesterday under that word.
  return () =>
    attempt(() => {
      const day = today(io.now(), seen.current.shelf)
      if (!day) return Promise.reject(new Error('there is no notebook for today’s note'))
      const from = document.activeElement
      return madeDay(day, seen.current.links.byId.has(day.id), io.makeDay)
        .then(() => io.refresh(qc, [day.id]))
        .then(() => navigate({to: '/', search: {n: day.id}}))
        .then(() => stayed(from) && onOpen(day.id))
    }, on)()
}
