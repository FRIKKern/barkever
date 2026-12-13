import {useCallback, useEffect, useState, useSyncExternalStore} from 'react'
import {bridge} from '../lib/ask'
import {THEME_KEY} from '../styles/tokens'
import {setSingleKeys} from './keys'

const RAIL_KEY = 'barkever.rail'
const AI_KEY = 'barkever.ai'
const SINGLE_KEYS_KEY = 'barkever.single-keys'

const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {}
}

export function toggleTheme() {
  const root = document.documentElement
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
  root.dataset.theme = dark ? 'light' : 'dark'
  write(THEME_KEY, root.dataset.theme)
}

export function useRail(): [boolean | null, () => void] {
  const [rail, setRail] = useState<boolean | null>(null)
  useEffect(() => {
    const v = read(RAIL_KEY)
    if (v) setRail(v === 'open')
  }, [])
  const toggle = useCallback(() => {
    const shown = rail ?? innerWidth > 1180
    write(RAIL_KEY, shown ? 'closed' : 'open')
    setRail(!shown)
  }, [rail])
  return [rail, toggle]
}

// A switch that is on unless this device turned it off. Kept in localStorage, like the theme and the rail: it works
// offline and is not tied to the account.
function onUnlessOff(key: string, apply: (on: boolean) => void) {
  const watchers = new Set<() => void>()
  let on = true
  const set = (v: boolean) => {
    on = v
    apply(v)
    watchers.forEach((w) => w())
  }
  const watch = (w: () => void) => (watchers.add(w), () => void watchers.delete(w))
  return function useSwitch(): [boolean, () => void] {
    const shown = useSyncExternalStore(watch, () => on, () => true)
    useEffect(() => set(read(key) !== 'off'), [])
    const toggle = useCallback(() => {
      write(key, on ? 'off' : 'on')
      set(!on)
    }, [])
    return [shown, toggle]
  }
}

export const useAi = onUnlessOff(AI_KEY, (on) => void bridge()?.setAi(on))

export const useSingleKeys = onUnlessOff(SINGLE_KEYS_KEY, setSingleKeys)
