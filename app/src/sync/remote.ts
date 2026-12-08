import {createServerFn} from '@tanstack/react-start'
import {isDelete} from '../server/deletes'
import {counts, docsById, manifest, mutate} from '../server/sync'

export const pushMutations = createServerFn({method: 'POST'})
  .validator((d: {mutations: unknown[]}) => d)
  .handler(({data}) => {
    const mutations = data?.mutations
    const invalidDelete = Array.isArray(mutations) && mutations.some((m) => m && typeof m === 'object' && 'delete' in m && !isDelete(m))
    return mutate(invalidDelete ? null : mutations)
  })

export const pullDocs = createServerFn({method: 'POST'})
  .validator((d: {type: 'note' | 'notebook'; ids: string[]}) => d)
  .handler(({data}) => docsById(data.type, data.ids))

export const pullManifest = createServerFn({method: 'GET'}).handler(() => manifest())

export const pullCounts = createServerFn({method: 'GET'}).handler(() => counts())
