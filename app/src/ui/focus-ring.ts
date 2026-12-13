// Focus the app moves by itself (the focused item vanished) must still show a ring.
// Chrome often does not match :focus-visible after a script calls focus(), so the
// element is marked until it loses focus or is pointed at, and base.css rings it.
export function ringFocus(el: HTMLElement) {
  const done = new AbortController()
  const drop = () => (el.removeAttribute('data-focus-ring'), done.abort())
  el.setAttribute('data-focus-ring', '')
  el.addEventListener('blur', drop, {signal: done.signal})
  el.addEventListener('pointerdown', drop, {signal: done.signal})
  el.focus({focusVisible: true} as FocusOptions)
}
