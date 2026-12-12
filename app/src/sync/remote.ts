import {createServerFn} from '@tanstack/react-start'
import {getRequest} from '@tanstack/react-start/server'
import {isDelete} from '../server/deletes'
import {currentReplica} from '../server/session'
import {counts, docsById, manifest, mutate} from '../server/sync'
import {withSyncDeadline} from './deadline'

export const pushMutations = createServerFn({method: 'POST'})
  .validator((d: {mutations: unknown[]}) => d)
  .handler(({data}) => {
    const mutations = data?.mutations
    const invalidDelete = Array.isArray(mutations) && mutations.some((m) => m && typeof m === 'object' && 'delete' in m && !isDelete(m))
    return withSyncDeadline(getRequest().signal, (signal) => mutate(invalidDelete ? null : mutations, signal))
  })

export const pullDocs = createServerFn({method: 'POST'})
  .validator((d: {type: 'note' | 'notebook'; ids: string[]}) => d)
  .handler(({data}) => withSyncDeadline(getRequest().signal, (signal) => docsById(data.type, data.ids, signal)))

export const pullManifest = createServerFn({method: 'GET'}).handler(() =>
  withSyncDeadline(getRequest().signal, async (signal) => ({...(await manifest(signal)), replica: await currentReplica()})),
)

export const pullCounts = createServerFn({method: 'GET'}).handler(() => withSyncDeadline(getRequest().signal, counts))
