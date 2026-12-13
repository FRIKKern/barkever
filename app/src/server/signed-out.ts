import {createHash, randomInt} from 'node:crypto'
import {chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

export const FILE = 'signed-out.json'
export const CAP = 10_000
const PRUNE_MS = 60 * 60 * 1000
// A generation drawn at random lies in [1, 2^48), well inside safe integers.
const FRESH = 2 ** 48
// How far the clock may step back from the latest second the list has seen before the list moves to a new generation.
// NTP keeps healthy servers within seconds, so 5 minutes leaves room for a slow sync or a VM resume.
export const JITTER_S = 5 * 60
// The last second a Date can hold, so every `seen` can be logged as an ISO date.
const LAST_S = 8_640_000_000_000

// The list's generation is stamped into every session this server seals (session.ts). Only a cookie of the list's current
// generation can pass, so moving to a new generation refuses every cookie issued before, without asking any clock. A move
// forgets the entries: every one of them is now of an earlier generation and refused by that alone. The generation is
// saved in the same file as the entries, so the two are always written together.
//
// Only generation 0 is predictable. Every move draws a random generation, never `+1` and never a fixed number:
// - a list that cannot be read, a list from before generations (v1) with a cutoff in force, a list past its cap, and a
//   clock seen to go back all draw a random one.
// - 0 is kept for no list at all and for a v1 list without a cutoff in force (with its entries).
// Why: PR 188/189 cannot read a v2 list. A rollback to them takes it as corrupt and rewrites it as a v1 list with a cutoff and
// no entries, so the generation and every sign-out listed under it are lost. If the redeploy then landed on a predictable
// generation (1, or the old one + 1), that could be the generation the v2 list had before the rollback, and a cookie
// signed out under it would pass again. A random generation meets any earlier one with a 2^-48 chance.
// Generation 0 can come back after a rollback, once the rolled-back server's cutoff has passed and it saved `before: 0`.
// That accepts nothing the rolled-back server did not accept at that moment: it accepts every unexpired cookie that is not
// on its list, and this list accepts only the generation-0 ones among them. A cookie issued before the rollback has expired
// by its cutoff, unless a clock ran ahead, which the rolled-back code cannot tell either. No rollback deletes the file.
//
// `seen` is the latest second the list has seen, saved with it. Entries leave the list when their cookie expires by this
// clock, and add() skips a cookie this clock calls expired. When a clock that ran ahead is set back, a cookie signed out in
// between is unexpired again and no longer listed. So a clock more than JITTER_S behind `seen` moves the list to a new
// generation once (and `seen` drops to the clock): every earlier sign-in must sign in again (fail closed). This is checked
// when the list opens, on every prune, and before refuses(), add() and generation() answer. Every save writes `seen`, and
// both ways an entry is lost save: a prune that drops one, and every add().
type Saved = {v: 2; generation: number; seen: number; hashes: Record<string, number>}
// A list saved before generations (PR 188/189). `before` was a cutoff in force when not 0.
type Before = {v: 1; before: number; hashes: Record<string, number>}
export type SignedOut = {
  refuses(cookie: string, exp: number, generation: number): boolean
  add(cookie: string, exp: number, generation: number): void
  prune(): void
  generation(): number
}

const fingerprint = (cookie: string) => createHash('sha256').update(cookie).digest('base64url')
const why = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? (e instanceof Error ? e.name : 'error')
const isExp = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0
export const isGeneration = isExp
const fresh = () => randomInt(1, FRESH)
const iso = (s: number) => new Date(s * 1000).toISOString()

function parse(text: string): {generation: number; seen: number; hashes: Record<string, number>; old: boolean} {
  const saved = JSON.parse(text) as Partial<Saved> | Partial<Before> | null
  const hashes = saved?.hashes
  if (typeof hashes !== 'object' || hashes === null || Array.isArray(hashes)) throw new SyntaxError('not a signed-out list')
  if (!Object.entries(hashes).every(([hash, exp]) => /^[A-Za-z0-9_-]{43}$/.test(hash) && isExp(exp))) throw new SyntaxError('not a signed-out list')
  if (saved?.v === 2 && isGeneration(saved.generation)) {
    const seen = saved.seen ?? 0
    if (isExp(seen) && seen <= LAST_S) return {generation: saved.generation, seen, hashes, old: false}
  }
  // A list from before generations holds only generation-0 cookies. A cutoff still in force there (`before` not 0) was
  // refusing earlier cookies; a random generation refuses all generation-0 cookies instead, so no clock decides which.
  // Sessions issued after that cutoff sign in once more.
  if (saved?.v === 1 && isExp(saved.before)) return saved.before ? {generation: fresh(), seen: 0, hashes: {}, old: true} : {generation: 0, seen: 0, hashes, old: true}
  throw new SyntaxError('not a signed-out list')
}

export function openSignedOut(dir: string | undefined, now = () => Date.now(), cap = CAP): SignedOut {
  const file = dir ? join(dir, FILE) : undefined
  const seconds = () => Math.floor(now() / 1000)
  let generation = 0
  let seen = 0
  let hashes = new Map<string, number>()
  let toldRefused = false

  const save = () => {
    if (!dir || !file) return
    const tmp = `${file}.${process.pid}.tmp`
    try {
      mkdirSync(dir, {recursive: true, mode: 0o700})
      writeFileSync(tmp, JSON.stringify({v: 2, generation, seen, hashes: Object.fromEntries(hashes)} satisfies Saved), {mode: 0o600})
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    } catch (e) {
      console.error(`[session] Could not save the signed-out list (${why(e)}); signed-out cookies stay refused until this server restarts`)
    }
  }

  const bump = () => {
    generation = fresh()
    hashes = new Map()
  }

  const watch = () => {
    const at = seconds()
    if (at < seen - JITTER_S) {
      console.warn(`[session] The clock went back from ${iso(seen)} to ${iso(at)}; the signed-out list starts a new generation, so every earlier sign-in is refused and must sign in again`)
      bump()
      seen = at
      return true
    }
    seen = Math.max(seen, at)
    return false
  }

  const prune = () => {
    const moved = watch()
    const at = seconds()
    const size = hashes.size
    for (const [hash, exp] of hashes) if (exp <= at) hashes.delete(hash)
    if (hashes.size > cap) {
      bump()
      console.warn(`[session] The signed-out list passed ${cap} entries; it starts a new generation, so every earlier sign-in is refused and must sign in again`)
    }
    return moved || hashes.size !== size
  }

  if (file) {
    let rewrite = false
    try {
      const saved = parse(readFileSync(file, 'utf8'))
      generation = saved.generation
      seen = saved.seen
      hashes = new Map(Object.entries(saved.hashes))
      rewrite = saved.old
      if (saved.old && generation) console.warn('[session] The signed-out list from before generations had a cutoff in force; it starts a new generation, so every earlier sign-in is refused and must sign in again')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        bump()
        rewrite = true
        console.warn(`[session] The signed-out list could not be read (${why(e)}); it starts a new generation, so every earlier sign-in is refused and must sign in again`)
      }
    }
    if (prune() || rewrite) save()
  } else {
    console.warn('[session] BARKEVER_DATA_DIR is not set: sign-outs are remembered only until this server restarts')
  }
  setInterval(() => prune() && save(), PRUNE_MS).unref()

  return {
    refuses(cookie, exp, of) {
      if (watch()) save()
      if (of === generation) return hashes.has(fingerprint(cookie))
      if (!toldRefused) {
        toldRefused = true
        console.warn(`[session] A session from generation ${of} was refused; the signed-out list is at generation ${generation}, so it must sign in again (logged once per server start)`)
      }
      return true
    },
    add(cookie, exp, of) {
      if (exp > seconds() && of === generation) hashes.set(fingerprint(cookie), exp)
      prune()
      save()
    },
    prune: () => void (prune() && save()),
    generation() {
      if (watch()) save()
      return generation
    },
  }
}
