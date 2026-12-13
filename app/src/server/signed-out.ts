import {createHash, randomInt} from 'node:crypto'
import {chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

export const FILE = 'signed-out.json'
export const CAP = 10_000
const PRUNE_MS = 60 * 60 * 1000
// A generation picked when the old one is lost lies in [1, 2^48), well inside safe integers even after many bumps.
const FRESH = 2 ** 48

// The list's generation is stamped into every session this server seals (session.ts). Only a cookie of the list's current
// generation can pass, so moving to a new generation refuses every cookie issued before, without asking any clock:
// - A list that cannot be read has lost its generation too, so it starts again at a fresh random generation. Every
//   earlier generation is refused, and a fresh one is a 2^-48 chance of meeting the lost one again.
// - A list that passes its cap moves to the next generation and forgets its entries: every entry is now of an earlier
//   generation and refused by that alone, so no dropped entry can come back to life.
// The generation is saved in the same file as the entries, so the two are always written together.
type Saved = {v: 2; generation: number; hashes: Record<string, number>}
// A list saved before generations (#188/#189). `before` was a cutoff in force when not 0.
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

function parse(text: string): {generation: number; hashes: Record<string, number>; old: boolean} {
  const saved = JSON.parse(text) as Partial<Saved> | Partial<Before> | null
  const hashes = saved?.hashes
  if (typeof hashes !== 'object' || hashes === null || Array.isArray(hashes)) throw new SyntaxError('not a signed-out list')
  if (!Object.entries(hashes).every(([hash, exp]) => /^[A-Za-z0-9_-]{43}$/.test(hash) && isExp(exp))) throw new SyntaxError('not a signed-out list')
  if (saved?.v === 2 && isGeneration(saved.generation)) return {generation: saved.generation, hashes, old: false}
  // A list from before generations holds only generation-0 cookies. A cutoff still in force there (`before` not 0) was
  // refusing earlier cookies; generation 1 refuses all generation-0 cookies instead, so no clock decides which. Sessions
  // issued after that cutoff sign in once more.
  if (saved?.v === 1 && isExp(saved.before)) return saved.before ? {generation: 1, hashes: {}, old: true} : {generation: 0, hashes, old: true}
  throw new SyntaxError('not a signed-out list')
}

export function openSignedOut(dir: string | undefined, now = () => Date.now(), cap = CAP): SignedOut {
  const file = dir ? join(dir, FILE) : undefined
  const seconds = () => Math.floor(now() / 1000)
  let generation = 0
  let hashes = new Map<string, number>()
  let toldRefused = false

  const save = () => {
    if (!dir || !file) return
    const tmp = `${file}.${process.pid}.tmp`
    try {
      mkdirSync(dir, {recursive: true, mode: 0o700})
      writeFileSync(tmp, JSON.stringify({v: 2, generation, hashes: Object.fromEntries(hashes)} satisfies Saved), {mode: 0o600})
      chmodSync(tmp, 0o600)
      renameSync(tmp, file)
    } catch (e) {
      console.error(`[session] Could not save the signed-out list (${why(e)}); signed-out cookies stay refused until this server restarts`)
    }
  }

  // Every cookie of an earlier generation is refused, so the entries are of no more use and are forgotten.
  const bump = (lost: boolean) => {
    generation = lost ? randomInt(1, FRESH) : generation + 1
    hashes = new Map()
  }

  const prune = () => {
    const at = seconds()
    const size = hashes.size
    for (const [hash, exp] of hashes) if (exp <= at) hashes.delete(hash)
    if (hashes.size > cap) {
      bump(false)
      console.warn(`[session] The signed-out list passed ${cap} entries; it starts generation ${generation}, so every earlier sign-in is refused and must sign in again`)
    }
    return hashes.size !== size
  }

  if (file) {
    try {
      const saved = parse(readFileSync(file, 'utf8'))
      generation = saved.generation
      hashes = new Map(Object.entries(saved.hashes))
      if (saved.old) {
        if (generation) console.warn('[session] The signed-out list from before generations had a cutoff in force; it starts generation 1, so every earlier sign-in is refused and must sign in again')
        save()
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        bump(true)
        console.warn(`[session] The signed-out list could not be read (${why(e)}); it starts a new generation, so every earlier sign-in is refused and must sign in again`)
        save()
      }
    }
    if (prune()) save()
  } else {
    console.warn('[session] BARKEVER_DATA_DIR is not set: sign-outs are remembered only until this server restarts')
  }
  setInterval(() => prune() && save(), PRUNE_MS).unref()

  return {
    refuses(cookie, exp, of) {
      if (of === generation) return hashes.has(fingerprint(cookie))
      if (!toldRefused) {
        toldRefused = true
        console.warn(`[session] A session from generation ${of} was refused; the signed-out list is at generation ${generation}, so it must sign in again (logged once per server start)`)
      }
      return true
    },
    add(cookie, exp, of) {
      if (exp <= seconds() || of !== generation) return
      hashes.set(fingerprint(cookie), exp)
      prune()
      save()
    },
    prune: () => void (prune() && save()),
    generation: () => generation,
  }
}
