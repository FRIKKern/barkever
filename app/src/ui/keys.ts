const onMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform)

export const typingIn = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

// New note and Today move focus into a note's title or text once that note is made. Until focus lands there, a letter is
// the start of what the person is typing into it, not a shortcut: T typed a beat after New note must not open Today and
// put the words in today's note (WCAG 2.1.4). The wait ends when focus moves anywhere (the editor took it, or the person
// went elsewhere, and then the note does not open), when the make ends without opening the note, or GRACE_MS after it
// opened, in case the editor never takes focus.
//
// The letters typed in the wait are kept, in order, and typed at the caret once focus lands in an editable field of the
// note being opened (its title, or its text for Today). They are dropped if the note does not open, if focus lands
// anywhere else, if the person clicks or taps during the wait, or when the grace time runs out. Keys with ⌘, Ctrl or
// Option, and keys that are part of an IME composition, are not kept.
//
// When the note does not open (storage full, say), the person is most likely still typing what they meant for it. Seen
// on the Air: «Typed» after New note with storage full, the note failed, and the next T opened Today and «yped» went
// into today's note. So after a failed open, letters and map keys stay text until the typing stops: QUIET_MS with no key
// (each key starts the wait again), or until focus moves. Printable keys typed then are discarded, not kept.
export const GRACE_MS = 1500
export const QUIET_MS = 1500
let waiting: object | undefined
let grace: ReturnType<typeof setTimeout> | undefined
let kept: string[] = []
let keeping = false
let into = ''
let holding = false
let quiet: ReturnType<typeof setTimeout> | undefined

const editable = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement && (t.isContentEditable || (/^(INPUT|TEXTAREA)$/.test(t.tagName) && !(t as HTMLInputElement).readOnly && !(t as HTMLInputElement).disabled))

const printable = (e: KeyboardEvent) => [...e.key].length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing && e.keyCode !== 229

const keep = (e: KeyboardEvent) => {
  if (!keeping || e.defaultPrevented || typingIn(e.target) || !printable(e)) return
  e.preventDefault()
  kept.push(e.key)
}

const drop = () => void ((keeping = false), (kept = []))

// Types `text` at the caret of `el`, as typing would: execCommand keeps the field's undo, and the input event it fires
// reaches React. Where execCommand is missing or refuses, a text field gets the text and an input event directly.
function typeAt(el: HTMLElement, text: string) {
  if (document.activeElement !== el) return
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) return
  if (!/^(INPUT|TEXTAREA)$/.test(el.tagName)) return
  const field = el as HTMLInputElement
  try {
    field.setRangeText(text, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, 'end')
  } catch {
    return
  }
  field.dispatchEvent(new Event('input', {bubbles: true}))
}

const landedIn = (e: FocusEvent) => {
  const el = e.composedPath?.()[0] ?? e.target
  const text = keeping ? kept.join('') : ''
  const ours = editable(el) && el.closest('[data-note-id]')?.getAttribute('data-note-id') === into
  stop()
  if (text && ours) queueMicrotask(() => typeAt(el, text))
}

// A key in the stand-down after a failed open: the quiet wait starts again, and a printable key is discarded.
const hush = (e: KeyboardEvent) => {
  clearTimeout(quiet)
  quiet = setTimeout(stop, QUIET_MS)
  if (!e.defaultPrevented && !typingIn(e.target) && printable(e)) e.preventDefault()
}

const standDown = () => {
  stop()
  holding = true
  quiet = setTimeout(stop, QUIET_MS)
  document.addEventListener('focusin', stop, true)
  window.addEventListener('keydown', hush)
}

const stop = () => {
  waiting = undefined
  holding = false
  clearTimeout(grace)
  clearTimeout(quiet)
  grace = quiet = undefined
  drop()
  document.removeEventListener('focusin', stop, true)
  window.removeEventListener('keydown', hush)
  document.removeEventListener('focusin', landedIn, true)
  document.removeEventListener('pointerdown', drop, true)
  document.removeEventListener('mousedown', drop, true)
  window.removeEventListener('keydown', keep)
}

// Starts the wait for the note `id`. Call the returned function once the make ends: true if the note was opened.
export function textComing(id: string): (opened: boolean) => void {
  stop()
  const mine = {}
  waiting = mine
  keeping = true
  into = id
  document.addEventListener('focusin', landedIn, true)
  document.addEventListener('pointerdown', drop, true)
  document.addEventListener('mousedown', drop, true)
  window.addEventListener('keydown', keep)
  return (opened) => {
    if (waiting !== mine) return
    if (!opened) return standDown()
    clearTimeout(grace)
    grace = setTimeout(() => waiting === mine && stop(), GRACE_MS)
  }
}

// Keys here are text, not shortcuts: focus is in a text field, on its way to one, or the person is still typing what
// they meant for a note that did not open.
export const forText = (t: EventTarget | null) => !!waiting || holding || typingIn(t)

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
