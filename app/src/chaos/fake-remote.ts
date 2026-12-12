import type {Manifest, Pushed, ServerDoc} from '../server/sync.ts'
import {replicaKey} from './fake-db.ts'

export type Remote = {
  mutate: (mutations: unknown[], signal?: AbortSignal) => Promise<Pushed>
  docs: (type: string, ids: string[], signal?: AbortSignal) => Promise<ServerDoc[]>
  manifest: (signal?: AbortSignal) => Promise<Manifest & {replica?: string | null}>
}

let current: Remote | undefined
let cookie: string | null | undefined
export const asked: string[] = []

export const answer = (r: Remote) => {
  current = r
  cookie = undefined
  asked.length = 0
}

export const signInElsewhere = (replica: string | null) => void (cookie = replica)

const account = () => (cookie === undefined ? replicaKey() : cookie)
const moved = (replica: string) => (replica === account() && account() !== null ? undefined : {moved: account()})

const remote = (rpc: string) => {
  asked.push(rpc)
  if (!current) throw new Error('chaos: no remote in use')
  return current
}

export const pushMutations = async ({data, signal}: {data: {mutations: unknown[]; replica: string}; signal?: AbortSignal}) => {
  const elsewhere = moved(data.replica)
  if (!elsewhere) return remote('push').mutate(data.mutations, signal)
  asked.push('push refused')
  return {status: 409 as const, docs: [], ...elsewhere}
}

export const pullDocs = async ({data, signal}: {data: {type: string; ids: string[]; replica: string}; signal?: AbortSignal}) => {
  const elsewhere = moved(data.replica)
  if (!elsewhere) return remote('docs').docs(data.type, data.ids, signal)
  asked.push('docs refused')
  return elsewhere
}

export const pullManifest = async ({signal}: {signal?: AbortSignal} = {}) => ({replica: account(), ...(await remote('manifest').manifest(signal))})

export const pullCounts = async ({signal}: {signal?: AbortSignal} = {}) => {
  const m = await remote('counts').manifest(signal)
  return {note: m.note.length, notebook: m.notebook.length}
}
