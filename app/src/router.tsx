import {QueryClient} from '@tanstack/react-query'
import {createRouter} from '@tanstack/react-router'
import {setupRouterSsrQueryIntegration} from '@tanstack/react-router-ssr-query'
import {routeTree} from './routeTree.gen'
import {parseUrlSearch} from './lib/url-search'

export function getRouter() {
  const queryClient = new QueryClient({defaultOptions: {queries: {refetchOnWindowFocus: false}}})
  const router = createRouter({routeTree, context: {queryClient}, parseSearch: parseUrlSearch, scrollRestoration: true, defaultPreload: 'intent'})
  setupRouterSsrQueryIntegration({router, queryClient})
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
