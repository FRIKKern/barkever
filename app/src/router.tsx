import {QueryClient} from '@tanstack/react-query'
import {createRouter, defaultParseSearch} from '@tanstack/react-router'
import {setupRouterSsrQueryIntegration} from '@tanstack/react-router-ssr-query'
import {routeTree} from './routeTree.gen'

function parseSearch(raw: string) {
  const parsed = defaultParseSearch(raw)
  if ('q' in parsed && typeof parsed.q !== 'string') return {...parsed, q: new URLSearchParams(raw).get('q')}
  return parsed
}

export function getRouter() {
  const queryClient = new QueryClient({defaultOptions: {queries: {refetchOnWindowFocus: false}}})
  const router = createRouter({routeTree, context: {queryClient}, parseSearch, scrollRestoration: true, defaultPreload: 'intent'})
  setupRouterSsrQueryIntegration({router, queryClient})
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
