import type {QueryClient} from '@tanstack/react-query'
import {meQuery} from './session'

export function registerWorker() {
  const sw = navigator.serviceWorker
  if (!sw) return
  if (import.meta.env.PROD) sw.register('/sw.js', {type: 'module'}).catch((e) => console.warn('offline shell', e))
  else void sw.getRegistrations().then((all) => all.forEach((r) => r.unregister()))
}

export const keepEditorFiles = () => navigator.serviceWorker?.ready.then((r) => r.active?.postMessage('keep'))

export function recheckOnReconnect(qc: QueryClient, signedOut: () => void, switched = signedOut) {
  let listening = true
  let pending = false
  const check = async () => {
    if (pending) return
    pending = true
    try {
      const before = qc.getQueryData(meQuery.queryKey)
      const me = await qc.fetchQuery({...meQuery, staleTime: 0}).catch(() => undefined)
      if (listening && me === null) signedOut()
      if (listening && me && before && me.replica !== before.replica) switched()
    } finally {
      pending = false
    }
  }
  addEventListener('online', check)
  return () => {
    listening = false
    removeEventListener('online', check)
  }
}
