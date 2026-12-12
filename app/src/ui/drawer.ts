import {useEffect, useRef, type RefObject} from 'react'

export const PHONE = '(max-width: 700px)'
const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])'

const stops = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => !el.closest('[hidden], [inert]'))

export function wrapTab(root: HTMLElement, e: KeyboardEvent): boolean {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return false
  const all = stops(root)
  if (!all.length) return false
  const edge = e.shiftKey ? all[0] : all[all.length - 1]
  const at = document.activeElement
  if (root.contains(at) && at !== edge) return false
  e.preventDefault()
  ;(e.shiftKey ? all[all.length - 1] : all[0]).focus()
  return true
}

export function useDrawer(self: RefObject<HTMLElement | null>, modal: boolean, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    const root = self.current
    if (!modal || !root) return
    root.querySelector<HTMLElement>(`:is(${TABBABLE}):not(.drawer-close)`)?.focus()
    const phone = matchMedia(PHONE)
    let open = true
    const shut = () => {
      if (!open || phone.matches) return
      open = false
      latest.current()
    }
    const onKey = (e: KeyboardEvent) => void wrapTab(root, e)
    document.addEventListener('keydown', onKey)
    phone.addEventListener('change', shut)
    shut()
    return () => {
      open = false
      document.removeEventListener('keydown', onKey)
      phone.removeEventListener('change', shut)
    }
  }, [modal])
}
