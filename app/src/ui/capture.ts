import {useQueryClient} from '@tanstack/react-query'
import {useNavigate} from '@tanstack/react-router'
import {opensNote} from './note-place'
import {refresh} from '../lib/library'
import {landing, type Search} from '../lib/scope'
import {createNote} from '../replica/local'
import {attempt, once, type Made} from './made'
import type {World} from './world'

export function useCapture(w: World, s: Search, on: Made) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const spot = landing(s, w.shelf)
  if (!spot) return null
  return () => {
    const id = `note-${crypto.randomUUID()}`
    const write = once(() => createNote({id, notebook: spot.notebook, tags: spot.tags, blockId: `${id}-p0`}))
    attempt(
      () =>
        write()
          .then(() => refresh(qc, [id]))
          .then(() => navigate({to: '/', search: {...spot.search, n: id}, ...opensNote})),
      on,
    )()
  }
}
