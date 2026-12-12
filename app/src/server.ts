import {createStartHandler, defaultStreamHandler} from '@tanstack/react-start/server'
import {withCachePolicy} from './server/cache-policy'

// TanStack Start's server entry (src/server.ts): the default handler, with every response passed through the shared cache policy.
export default {fetch: withCachePolicy(createStartHandler(defaultStreamHandler))}
