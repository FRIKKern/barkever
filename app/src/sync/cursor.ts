export const SETTLE_MS = 60_000
export const validEventId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id >= 0

export type Kept = {cursor: number | null; seen: number[]}

export function keeper(kept: Kept, clock: () => number) {
  const since = validEventId(kept.cursor) ? kept.cursor : null
  const seen = new Set(Array.isArray(kept.seen) ? kept.seen.filter(validEventId) : [])
  const marks: {at: number; id: number}[] = []
  let cursor = since
  let top = -Infinity
  let stoppedAt: number | undefined
  const now = () => stoppedAt ?? clock()

  const settle = () => {
    const cut = now() - SETTLE_MS
    let n = 0
    for (; n < marks.length && marks[n].at <= cut; n++) cursor = Math.max(cursor ?? -Infinity, marks[n].id)
    marks.splice(0, n)
    if (stoppedAt !== undefined) marks.length = 0
    if (cursor !== null) for (const id of seen) if (id <= cursor) seen.delete(id)
  }

  return {
    since,
    seen: (id: number) => seen.has(id),
    saw(id: number) {
      if (!validEventId(id)) return
      seen.add(id)
      if (stoppedAt !== undefined || id <= top) return
      top = id
      marks.push({at: now(), id})
    },
    stop({discardPending = false} = {}) {
      stoppedAt ??= clock()
      if (discardPending) marks.length = 0
    },
    keep(): Kept & {due: number | undefined} {
      settle()
      return {cursor, seen: [...seen], due: marks.length ? marks[0].at + SETTLE_MS - now() : undefined}
    },
  }
}
