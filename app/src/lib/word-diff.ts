export type Piece = {kind: 'same' | 'del' | 'ins'; text: string}

const words = (s: string) => s.split(/\s+/).filter(Boolean)
const MAX_CELLS = 1_000_000

export function wordDiff(before: string, after: string): Piece[] {
  const pre = words(before)
  const post = words(after)
  let start = 0
  let endPre = pre.length
  let endPost = post.length
  while (start < endPre && start < endPost && pre[start] === post[start]) start++
  while (endPre > start && endPost > start && pre[endPre - 1] === post[endPost - 1]) {
    endPre--
    endPost--
  }
  const a = pre.slice(start, endPre)
  const b = post.slice(start, endPost)
  const out: Piece[] = []
  const push = (kind: Piece['kind'], text: string) => {
    if (!text) return
    const last = out.at(-1)
    if (last?.kind === kind) last.text += ` ${text}`
    else out.push({kind, text})
  }
  push('same', pre.slice(0, start).join(' '))
  const width = b.length + 1
  const cells = (a.length + 1) * width
  if (!a.length || !b.length || cells > MAX_CELLS) {
    push('del', a.join(' '))
    push('ins', b.join(' '))
  } else {
    const lcs = new Uint32Array(cells)
    const at = (i: number, j: number) => i * width + j
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        lcs[at(i, j)] = a[i] === b[j] ? lcs[at(i + 1, j + 1)] + 1 : Math.max(lcs[at(i + 1, j)], lcs[at(i, j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        push('same', a[i++])
        j++
      } else if (j >= b.length || (i < a.length && lcs[at(i + 1, j)] >= lcs[at(i, j + 1)])) push('del', a[i++])
      else push('ins', b[j++])
    }
  }
  push('same', pre.slice(endPre).join(' '))
  return out
}
