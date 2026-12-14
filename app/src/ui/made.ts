import type {refresh} from '../lib/library'
import type {createNote, makeDay} from '../replica/local'

// `n` is the order in which the try started, so an older try's late answer cannot undo what a newer one showed.
export type Made = {done: (n?: number) => void; fail: (e: unknown, retry: () => void, n?: number) => void}

// What New note and Today write, read back and take as the time. The app passes nothing and gets the real ones; the
// wiring test passes writes that fail, so it can see the failure reach the screen.
export type Io = {createNote: typeof createNote; makeDay: typeof makeDay; refresh: typeof refresh; now: () => Date}

let started = 0

// One try at a time: a second Try again while the first is still writing does nothing, so it neither writes twice nor
// says the failure twice.
export function attempt(steps: () => Promise<unknown>, on: Made): () => void {
  let busy = false
  const run = () => {
    if (busy) return
    busy = true
    const n = ++started
    void steps()
      .finally(() => (busy = false))
      .then(
        () => on.done(n),
        (e: unknown) => on.fail(e, run, n),
      )
  }
  return run
}

// The write, then the steps after it: a retry after a later step failed (refresh, navigate) does not write again, or a
// blank note would replace words that reached that note in the meantime, from another tab for one.
export function once(write: () => Promise<unknown>): () => Promise<void> {
  let written = false
  return () => (written ? Promise.resolve() : write().then(() => void (written = true)))
}

export const outOfRoom = (e: unknown): boolean => {
  for (let at = e, depth = 0; at && typeof at === 'object' && depth < 4; at = (at as {cause?: unknown}).cause, depth++) if ((at as {name?: unknown}).name === 'QuotaExceededError') return true
  return false
}
