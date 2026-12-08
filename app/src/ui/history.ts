import {useEffect, useRef} from 'react'
import {useLocation, useRouter} from '@tanstack/react-router'
import {listOf, parseSearch, sameList, type Search} from '../lib/scope'

const visited = new Map<number, Search>()

function previousSearch(index: number, decode: (raw: string) => Record<string, unknown>): Search | undefined {
  const seen = visited.get(index - 1)
  if (seen) return seen
  const navigation = window.navigation
  const current = navigation?.currentEntry
  const url = current && navigation.entries()[current.index - 1]?.url
  if (!url) return
  const previous = new URL(url)
  if (previous.pathname === window.location.pathname) return parseSearch(decode(previous.search))
}

export type BackStep = {to: Search; go: () => void}

export function useBackStep(s: Search): BackStep {
  const router = useRouter()
  const at = useLocation({select: (l) => l.state.__TSR_index})
  useEffect(() => void visited.set(at, s), [at, s])
  const prev = previousSearch(at, router.options.parseSearch)
  const behind = prev && sameList(prev, s) ? prev : undefined
  return {to: behind ?? listOf(s), go: () => (behind ? router.history.back() : void router.navigate({to: '/', search: listOf(s), replace: true}))}
}

export function useLeave(id: string | undefined, onLeave: (left: string) => void) {
  const shown = useRef(id)
  useEffect(() => {
    const left = shown.current
    shown.current = id
    if (left && left !== id) onLeave(left)
  }, [id])
}

const sameSearch = (a: Search | undefined, b: Search) => !!a && (['nb', 'tag', 'q', 'n', 'view', 'line'] as const).every((k) => a[k] === b[k])

export function useLeaveView(s: Search): () => void {
  const router = useRouter()
  const at = useLocation({select: (l) => l.state.__TSR_index})
  const to: Search = {...s, view: undefined}
  return () => (sameSearch(previousSearch(at, router.options.parseSearch), to) ? router.history.back() : void router.navigate({to: '/', search: to, replace: true}))
}
