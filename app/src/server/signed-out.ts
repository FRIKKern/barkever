import {createHash} from 'node:crypto'
import {chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

export const FILE = 'signed-out.json'
export const CAP = 10_000
const PRUNE_MS = 60 * 60 * 1000
// How far a saved cutoff may sit past what this clock can issue (now + maxAge) before it is treated as set by a clock that
// ran ahead. NTP keeps healthy servers within seconds, so 5 minutes leaves room for a slow sync or a VM resume without
// ever clamping a cutoff this server set honestly; past it, a cutoff would lock every new sign-in out until it passes.
export const SKEW_S = 5 * 60

type Saved = {v: 1; before: number; hashes: Record<string, number>}
export type SignedOut = {refuses(cookie: string, exp: number): boolean; add(cookie: string, exp: number): void; prune(): void; cutoff(): number}

const fingerprint = (cookie: string) => createHash('sha256').update(cookie).digest('base64url')
const why = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? (e instanceof Error ? e.name : 'error')
const isExp = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0

function parse(text: string): Saved {
  const saved = JSON.parse(text) as Partial<Saved> | null
  if (saved?.v !== 1 || !isExp(saved.before) || typeof saved.hashes !== 'object' || saved.hashes === null || Array.isArray(saved.hashes))
    throw new SyntaxError('not a signed-out list')
  if (!Object.entries(saved.hashes).every(([hash, exp]) => /^[A-Za-z0-9_-]{43}$/.test(hash) && isExp(exp))) throw new SyntaxError('not a signed-out list')
  return saved as Saved
}

export function openSignedOut(dir: string | undefined, maxAge: number, now = () => Date.now(), cap = CAP): SignedOut {
  const file = dir ? join(dir, FILE) : undefined
  const seconds = () => Math.floor(now() / 1000)
  let before = 0
  let hashes = new Map<string, number>()
  let toldRefused = false
  const iso = (s: number) => new Date(s * 1000).toISOString()

  const save = () => {
    if (!dir || !file) return
    const tmp = `${file}.${process.pid}.tmp`
    try {
      mkdirSync(dir, {recursive: true, mode: 0o700})
      writeFileSync(tmp, JSON.stringify({v: 1, before, hashes: Object.fromEntries(hashes)} satisfies Saved), {mode: 0o600})
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    } catch (e) {
      console.error(`[session] Could not save the signed-out list (${why(e)}); signed-out cookies stay refused until this server restarts`)
    }
  }

  const prune = () => {
    const at = seconds()
    const size = hashes.size
    for (const [hash, exp] of hashes) if (exp <= at || exp <= before) hashes.delete(hash)
    if (before && before <= at) before = 0
    if (hashes.size > cap) {
      const kept = [...hashes].sort((a, b) => b[1] - a[1])
      before = Math.max(before, kept[cap]![1])
      hashes = new Map(kept.slice(0, cap).filter(([, exp]) => exp > before))
      console.warn(`[session] The signed-out list passed ${cap} entries; every cookie that expires by ${new Date(before * 1000).toISOString()} is refused`)
    }
    return hashes.size !== size
  }

  // A cutoff from a clock that ran ahead would refuse every new sign-in until it passes. Clamp it to what this clock issues
  // now: every cookie from before the clamp still expires by it and stays refused; only cookies issued after it pass.
  const clamp = () => {
    const fresh = seconds() + maxAge
    if (before <= fresh + SKEW_S) return
    console.warn(`[session] The signed-out cutoff ${iso(before)} was more than ${SKEW_S} s ahead of this server's clock; it is now ${iso(fresh)}, so new sign-ins work again (reason: clock skew)`)
    before = fresh
    save()
  }

  if (file) {
    try {
      const saved = parse(readFileSync(file, 'utf8'))
      before = saved.before
      hashes = new Map(Object.entries(saved.hashes))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        before = seconds() + maxAge
        console.warn(`[session] The signed-out list could not be read (${why(e)}); every earlier sign-in is refused and must sign in again`)
        save()
      }
    }
    clamp()
    if (prune()) save()
  } else {
    console.warn('[session] BARKEVER_DATA_DIR is not set: sign-outs are remembered only until this server restarts')
  }
  setInterval(() => prune() && save(), PRUNE_MS).unref()

  return {
    refuses(cookie, exp) {
      clamp()
      if (exp > before) return hashes.has(fingerprint(cookie))
      if (!toldRefused) {
        toldRefused = true
        console.warn(`[session] A session was refused by the signed-out cutoff: cookies that expire by ${iso(before)} must sign in again (logged once per server start)`)
      }
      return true
    },
    add(cookie, exp) {
      if (exp <= seconds()) return
      hashes.set(fingerprint(cookie), exp)
      prune()
      save()
    },
    prune: () => void (prune() && save()),
    cutoff: () => (clamp(), before),
  }
}
