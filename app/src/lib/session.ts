import {queryOptions} from '@tanstack/react-query'
import {createServerFn} from '@tanstack/react-start'
import {cancelInBrowser, pollInBrowser, signIn, signInEnded, startInBrowser, whoAmI, type Me, type SignIn} from '../server/session'
import {offered} from '../server/browser-sign-in'

const fetchMe = createServerFn({method: 'GET'}).handler(() => whoAmI())

export const meQuery = queryOptions({queryKey: ['me'], staleTime: Infinity, queryFn: (): Promise<Me> => fetchMe()})

export const signInFn = createServerFn({method: 'POST'})
  .validator((d: SignIn) => d)
  .handler(({data}) => signIn(data))

export const signInEndedFn = createServerFn({method: 'GET'}).handler(() => signInEnded())

export const browserSignInOffered = createServerFn({method: 'GET'}).handler(() => offered())

const flowId = (d: unknown) => (typeof d === 'string' ? d : '')

export const startInBrowserFn = createServerFn({method: 'POST'}).handler(() => startInBrowser())

export const pollInBrowserFn = createServerFn({method: 'POST'})
  .validator(flowId)
  .handler(({data}) => pollInBrowser(data))

export const cancelInBrowserFn = createServerFn({method: 'POST'})
  .validator(flowId)
  .handler(({data}) => cancelInBrowser(data))
