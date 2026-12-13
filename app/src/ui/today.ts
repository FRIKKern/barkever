import {useQueryClient} from '@tanstack/react-query'
import {useNavigate} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {refresh} from '../lib/library'
import {recorded} from '../lib/saver'
import {today, type Day} from '../lib/today'
import {makeDay} from '../replica/local'
import {attempt, type Made} from './made'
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

export function useToday(w: World, onOpen: (id: string) => void, on: Made) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  if (!today(new Date(), w.shelf)) return null
  return () => {
    const day = today(new Date(), w.shelf)!
    attempt(
      () =>
        madeDay(day, w.links.byId.has(day.id))
          .then(() => refresh(qc, [day.id]))
          .then(() => navigate({to: '/', search: {n: day.id}, ...opensNote}))
          .then(() => onOpen(day.id)),
      on,
    )()
  }
}
