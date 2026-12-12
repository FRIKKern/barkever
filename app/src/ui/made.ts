export type Made = {done: () => void; fail: (e: unknown, retry: () => void) => void}

export function attempt(steps: () => Promise<unknown>, on: Made): () => void {
  const run = () => void steps().then(on.done, (e: unknown) => on.fail(e, run))
  return run
}

export const outOfRoom = (e: unknown): boolean => {
  for (let at = e, depth = 0; at && typeof at === 'object' && depth < 4; at = (at as {cause?: unknown}).cause, depth++) if ((at as {name?: unknown}).name === 'QuotaExceededError') return true
  return false
}
