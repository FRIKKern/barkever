import type {Manifest, Pushed, ServerDoc} from '../server/sync.ts'
import {replicaKey} from './fake-db.ts'

export type Remote = {
  mutate: (mutations: unknown[], signal?: AbortSignal) => Promise<Pushed>
  docs: (type: string, ids: string[], signal?: AbortSignal) => Promise<ServerDoc[]>
  manifest: (signal?: AbortSignal) => Promise<Manifest & {replica?: string | null}>
}

let current: Remote | undefined

export const answer = (r: Remote) => void (current = r)

const remote = () => {
  if (!current) throw new Error('chaos: no remote in use')
  return current
}

export const pushMutations = ({data, signal}: {data: {mutations: unknown[]}; signal?: AbortSignal}) => remote().mutate(data.mutations, signal)

export const pullDocs = ({data, signal}: {data: {type: string; ids: string[]}; signal?: AbortSignal}) => remote().docs(data.type, data.ids, signal)

export const pullManifest = async ({signal}: {signal?: AbortSignal} = {}) => ({replica: replicaKey() as string | null, ...(await remote().manifest(signal))})

export const pullCounts = async ({signal}: {signal?: AbortSignal} = {}) => {
  const m = await remote().manifest(signal)
  return {note: m.note.length, notebook: m.notebook.length}
}
