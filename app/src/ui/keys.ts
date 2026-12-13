const onMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform)

export const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

export const primaryKey = (e: KeyboardEvent) => (onMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

export function capturesKey(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== 'n' || e.altKey || e.repeat) return false
  return e.metaKey || e.ctrlKey ? primaryKey(e) && !e.shiftKey : !typingIn(e.target)
}

export const opensPalette = (e: KeyboardEvent) => e.key.toLowerCase() === 'k' && primaryKey(e) && !e.altKey && !e.shiftKey
