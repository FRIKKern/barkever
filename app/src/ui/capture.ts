import {useQueryClient} from '@tanstack/react-query'
import {useNavigate} from '@tanstack/react-router'
import {refresh} from '../lib/library'
import {landing, type Search} from '../lib/scope'
import {createNote} from '../replica/local'
import {attempt, once, type Io, type Made} from './made'
import type {World} from './world'

export function useCapture(w: World, s: Search, on: Made, io: Pick<Io, 'createNote' | 'refresh'> = {createNote, refresh}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const spot = landing(s, w.shelf)
  if (!spot) return null
  return () => {
    const id = `note-${crypto.randomUUID()}`
    const write = once(() => io.createNote({id, notebook: spot.notebook, tags: spot.tags, blockId: `${id}-p0`}))
    attempt(
      () =>
        write()
          .then(() => io.refresh(qc, [id]))
          .then(() => navigate({to: '/', search: {...spot.search, n: id}})),
      on,
    )()
  }
}
