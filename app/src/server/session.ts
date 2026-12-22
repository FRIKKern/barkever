import '@tanstack/react-start/server-only'
import {randomBytes} from 'node:crypto'
import {deleteCookie as dropCookie, getCookie, setCookie, setResponseHeader} from '@tanstack/react-start/server'
import {replicaName} from '../replica/name.ts'
import {seal, unseal} from './seal'
import {isGeneration, openSignedOut, type SignedOut} from './signed-out.ts'
import {barkparkConfig} from './config.ts'
import {requireProductionDenial} from './e2e-isolation.ts'
import {appTokenStatus, CALL_MS, cancel, noWorkspace, poll, refusesAccess, revoke, start, type Polled, type Started} from './browser-sign-in.ts'

export const COOKIE = 'bk_session'
export const ENDED = 'bk_ended'
const ENDED_S = 600
const MAX_AGE = 60 * 60 * 24 * 30

// `gen` is the signed-out list generation the session was sealed in (signed-out.ts); only the list's current generation
// passes. Compatibility rule: a cookie sealed before generations has no `gen` and counts as generation 0, so it stays
// valid while the list is at generation 0 and is refused from the first bump on. A `gen` that is not a whole number of
// 0 or more is refused.
type Session = {email: string; token: string; exp: number; kind?: 'app'; gen?: number}
const generationOf = (s: Session) => s.gen ?? 0
export type Me = {email: string | null; replica: string} | null
export type SignIn = {email: string; password: string; code?: string}
type SignInResult = {ok: true} | {ok: false; mfa: boolean; message: string; retry?: true}
export type BrowserStep = Polled
export type {Started}

export const sharedToken = () => import.meta.env.DEV && process.env.BARKEVER_E2E !== '1' && process.env.BARKEVER_SHARED_TOKEN === '1'
const usableEmail = (email: unknown): email is string => typeof email === 'string' && email.trim().length > 0
const usableToken = (token: unknown): token is string => typeof token === 'string' && /^[a-z0-9._~+/-]+=*$/i.test(token)

let secret: string | undefined
function sessionSecret(): string {
  if (secret) return secret
  const set = process.env.BARKEVER_SESSION_SECRET?.trim()
  if (set && set.length < 32) throw new Error('BARKEVER_SESSION_SECRET needs 32 or more random characters')
  if (!set) console.warn('[session] BARKEVER_SESSION_SECRET is not set: sign-ins end when this server restarts')
  return (secret = set || randomBytes(32).toString('base64url'))
}

let ended: {dir: string | undefined; list: SignedOut} | undefined
function signedOut(): SignedOut {
  const dir = process.env.BARKEVER_DATA_DIR?.trim() || undefined
  if (!ended || ended.dir !== dir) ended = {dir, list: openSignedOut(dir)}
  return ended.list
}
// Load the list when the server starts, so a corrupt list moves to its new generation before any new cookie is issued.
if (process.env.BARKEVER_DATA_DIR?.trim()) signedOut()

function sealedHere(raw: string | undefined): Session | undefined {
  const s = raw ? unseal<Session>(raw, sessionSecret()) : undefined
  return s && usableEmail(s.email) && usableToken(s.token) && Number.isSafeInteger(s.exp) && (s.gen === undefined || isGeneration(s.gen)) ? s : undefined
}

function opened(raw: string | undefined): Session | undefined {
  const s = sealedHere(raw)
  return s && s.exp * 1000 > Date.now() ? s : undefined
}

function readSession(): Session | undefined {
  const raw = getCookie(COOKIE)
  const s = opened(raw)
  return s && !signedOut().refuses(raw!, s.exp, generationOf(s)) ? s : undefined
}

// A cookie this clock calls expired is handed to the list too: the clock may run ahead, and the list must see that clock
// to move on when it goes back (signed-out.ts).
const deleteCookie: typeof dropCookie = (name, options) => {
  const raw = getCookie(name)
  const s = name === COOKIE ? sealedHere(raw) : undefined
  if (s) signedOut().add(raw!, s.exp, generationOf(s))
  dropCookie(name, options)
}

export const sessionToken = () => readSession()?.token

const auth = async (path: string, init: RequestInit = {}) =>
  fetch(`${barkparkConfig().origin}/v1/auth${path}`, {...init, redirect: 'error', signal: AbortSignal.timeout(CALL_MS)})

const replicaOf = (email: string | null) => replicaName(email, barkparkConfig().dataset)

export async function currentReplica(): Promise<string | null> {
  if (sharedToken()) return replicaOf(null)
  const s = readSession()
  return s ? replicaOf(s.email) : null
}

export type Moved = {moved: string | null}

export async function movedFrom(replica: unknown): Promise<Moved | undefined> {
  const current = await currentReplica()
  return current !== null && replica === current ? undefined : {moved: current}
}

// For calls whose old client drops its queued work on any answer: a tab still running the code from before the replica
// check names no replica, so it gets an error instead of {moved}, keeps what it queued and retries until it is reloaded.
export async function movedOrStale(replica: unknown): Promise<Moved | undefined> {
  if (typeof replica !== 'string') throw new Error('this tab runs older Barkever code; reload it')
  return movedFrom(replica)
}

// A cookie that no longer opens a session ended without a sign-out: a sign-out deletes it. When Barkpark refuses the
// token, whoAmI deletes the cookie and leaves ENDED for the sign-in page to read.
export const signInEnded = () => !readSession() && (getCookie(ENDED) === '1' || !!getCookie(COOKIE))

export async function whoAmI(): Promise<Me> {
  setResponseHeader('cache-control', 'private, no-store')
  if (sharedToken()) return {email: null, replica: await replicaOf(null)}
  const s = readSession()
  if (!s) return null
  const status = await (s.kind === 'app' ? appTokenStatus(s.token) : auth('/me', {headers: {authorization: `Bearer ${s.token}`}}).then((res) => res.status)).catch(() => undefined)
  if (status !== 401) return {email: s.email, replica: await replicaOf(s.email)}
  setCookie(ENDED, '1', {httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: ENDED_S})
  deleteCookie(COOKIE, {path: '/'})
  return null
}

const UNANSWERED = 'Barkpark didn’t answer. Check your connection and try again.'

/** Barkpark could not be reached or did not answer in time: worth another try. Anything else, like a bad BARKPARK_URL, still throws. */
const unanswered = (e: unknown) => {
  if (e instanceof Error && ['TypeError', 'TimeoutError', 'AbortError'].includes(e.name)) return null
  throw e
}

function notOpened(status: number | undefined, email: string): SignInResult {
  if (status === undefined) return {ok: false, mfa: false, retry: true, message: UNANSWERED}
  if (refusesAccess(status)) return {ok: false, mfa: false, message: noWorkspace(email, barkparkConfig().origin)}
  if (status >= 500 || status === 429) return {ok: false, mfa: false, retry: true, message: `Barkpark could not open your notes right now (${status}). Try again in a moment.`}
  return {ok: false, mfa: false, message: `Barkpark could not open your notes (${status}).`}
}

export async function signIn({email, password, code}: SignIn): Promise<SignInResult> {
  const e2e = process.env.BARKEVER_E2E === '1'
  const res = await auth('/login', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email: email.trim(), password, ...(code?.trim() && {totp_code: code.trim()})}),
  }).catch(unanswered)
  if (!res) return {ok: false, mfa: false, retry: true, message: UNANSWERED}
  const body = (await res.json().catch(() => null)) as {token?: unknown; user?: {email?: unknown}; error?: {code?: unknown}} | null
  if (res.ok && usableToken(body?.token)) {
    if (e2e) {
      try {
        await requireProductionDenial(barkparkConfig().origin, body.token)
      } catch {
        await endSession(body.token)
        return {ok: false, mfa: false, message: 'E2E sign-in requires Barkpark to refuse access to barkever/production.'}
      }
    }
    const accountEmail = usableEmail(body.user?.email) ? body.user.email : email.trim().toLowerCase()
    const status = await appTokenStatus(body.token).catch(() => undefined)
    if (status === undefined || status < 200 || status > 299) {
      await endSession(body.token)
      return notOpened(status, accountEmail)
    }
    keep({email: accountEmail, token: body.token})
    return {ok: true}
  }
  const why = body?.error?.code
  if (why === 'mfa_required') return {ok: false, mfa: true, message: code ? 'That code didn’t work. Try the next one.' : 'Enter the code from your authenticator app.'}
  if (why === 'invalid_credentials') return {ok: false, mfa: false, message: 'That email and password don’t match.'}
  if (res.status >= 500 || res.status === 429) return {ok: false, mfa: false, retry: true, message: `Barkpark could not sign you in right now (${res.status}). Try again in a moment.`}
  return {ok: false, mfa: false, message: `Barkpark could not sign you in (${res.status}).`}
}

function keep(s: Omit<Session, 'exp'>) {
  // The list must be open before a cookie is issued, so the cookie carries the generation the list is at (a corrupt list
  // has moved to its new one by then). A new session lives MAX_AGE from now and never longer: nothing on the list can
  // stretch it.
  const gen = signedOut().generation()
  const session: Session = {...s, exp: Math.floor(Date.now() / 1000) + MAX_AGE, gen}
  setCookie(COOKIE, seal(session, sessionSecret()), {httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: MAX_AGE})
  if (getCookie(ENDED)) dropCookie(ENDED, {path: '/'})
}

export const startInBrowser = (): Promise<Started> => start()

export const cancelInBrowser = (flow: string): BrowserStep => cancel(flow)

export const pollInBrowser = (flow: string): Promise<BrowserStep> => poll(flow, (email, token) => keep({email, token, kind: 'app'}))

const failure = (e: unknown) => (e instanceof Error ? e.name : 'error')

const endSession = (token: string): Promise<string | undefined> =>
  auth('/logout', {method: 'DELETE', headers: {authorization: `Bearer ${token}`}}).then((res) => (void res.body?.cancel(), res.ok ? undefined : `HTTP ${res.status}`), failure)

// The longest the sign-out answer can wait for Barkpark: the logout and the revoke each abort
// after this. ui/sign-out.ts POST_LIMIT_MS (25 s) must stay clearly above it, so a hung
// Barkpark still lets the cookie deletion reach the browser.
export const UPSTREAM_ABORT_MS = CALL_MS

// The answer waits until Barkpark has ended the session (or refused, failed or aborted), so the
// 303 never goes out while the sealed cookie's token still works at Barkpark.
export async function signOut() {
  const s = readSession()
  deleteCookie(COOKIE, {path: '/'})
  if (!s) return
  const why = await (s.kind === 'app' ? revoke(s.token) : endSession(s.token))
  if (why) console.warn(`[session] sign-out: this browser is signed out, but Barkpark has not confirmed it ${s.kind === 'app' ? 'revoked the app token' : 'ended the session'} (${why})`)
}
