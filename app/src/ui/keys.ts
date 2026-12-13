const onMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform)

export const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

// New note and Today move focus into a note's title or text once that note is made. Until focus lands there, a letter is
// the start of what the person is typing into it, not a shortcut: T typed a beat after New note must not open Today and
// put the words in today's note (WCAG 2.1.4). The wait ends when focus moves anywhere (the editor took it, or the person
// went elsewhere, and then the note does not open), when the make ends without opening the note, or GRACE_MS after it
// opened, in case the editor never takes focus.
export const GRACE_MS = 1500
let waiting: object | undefined
let grace: ReturnType<typeof setTimeout> | undefined

const stop = () => {
  waiting = undefined
  clearTimeout(grace)
  document.removeEventListener('focusin', stop, true)
}

export function textComing(): (opened: boolean) => void {
  stop()
  const mine = {}
  waiting = mine
  document.addEventListener('focusin', stop, true)
  return (opened) => {
    if (waiting !== mine) return
    if (!opened) return stop()
    clearTimeout(grace)
    grace = setTimeout(() => waiting === mine && stop(), GRACE_MS)
  }
}

// Keys here are text, not shortcuts: focus is in a text field, or on its way to one.
export const forText = (t: EventTarget | null) => !!waiting || typingIn(t)

// Single-key shortcuts can be turned off in the sidebar (WCAG 2.1.4). Off, a plain letter or map key does nothing;
// shortcuts with ⌘ or Ctrl stay.
let single = true
export const singleKeysOn = () => single
export const setSingleKeys = (on: boolean) => void (single = on)
const bare = (t: EventTarget | null) => single && !forText(t)

export const primaryKey = (e: KeyboardEvent) => (onMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

export function capturesKey(e: KeyboardEvent): boolean {
  if (e.key.toLowerCase() !== 'n' || e.altKey || e.repeat) return false
  return e.metaKey || e.ctrlKey ? primaryKey(e) && !e.shiftKey : bare(e.target)
}

export const opensPalette = (e: KeyboardEvent) => e.key.toLowerCase() === 'k' && primaryKey(e) && !e.altKey && !e.shiftKey

export const plainKey = (e: KeyboardEvent, key: string) => e.key === key && !e.metaKey && !e.ctrlKey && !e.altKey && bare(e.target)

export const todayKey = (e: KeyboardEvent) => e.key.toLowerCase() === 't' && !e.shiftKey && !e.repeat && plainKey(e, e.key)

const ZOOM = new Map([['+', 1], ['=', 1], ['-', -1], ['0', 0]])

// The map's zoom step for a plain key: 1 in, -1 out, 0 to fit all.
export const mapKey = (e: KeyboardEvent) => (plainKey(e, e.key) ? ZOOM.get(e.key) : undefined)
