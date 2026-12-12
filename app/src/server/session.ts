import '@tanstack/react-start/server-only'
import {randomBytes} from 'node:crypto'
import {deleteCookie, getCookie, setCookie, setResponseHeader} from '@tanstack/react-start/server'
import {replicaName} from '../replica/name.ts'
import {seal, unseal} from './seal'
import {barkparkConfig} from './config.ts'
import {requireProductionDenial} from './e2e-isolation.ts'
import {appTokenStatus, cancel, poll, revoke, start, type Polled, type Started} from './browser-sign-in.ts'

export const COOKIE = 'bk_session'
const MAX_AGE = 60 * 60 * 24 * 30

type Session = {email: string; token: string; exp: number; kind?: 'app'}
export type Me = {email: string | null; replica: string} | null
export type SignIn = {email: string; password: string; code?: string}
type SignInResult = {ok: true} | {ok: false; mfa: boolean; message: string}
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

function readSession(): Session | undefined {
  const raw = getCookie(COOKIE)
  const s = raw ? unseal<Session>(raw, sessionSecret()) : undefined
  return s && usableEmail(s.email) && usableToken(s.token) && Number.isSafeInteger(s.exp) && s.exp * 1000 > Date.now() ? s : undefined
}

export const sessionToken = () => readSession()?.token

const auth = async (path: string, init: RequestInit = {}) =>
  fetch(`${barkparkConfig().origin}/v1/auth${path}`, {...init, redirect: 'error', signal: AbortSignal.timeout(10_000)})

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

export async function whoAmI(): Promise<Me> {
  setResponseHeader('cache-control', 'private, no-store')
  if (sharedToken()) return {email: null, replica: await replicaOf(null)}
  const s = readSession()
  if (!s) return null
  const status = await (s.kind === 'app' ? appTokenStatus(s.token) : auth('/me', {headers: {authorization: `Bearer ${s.token}`}}).then((res) => res.status)).catch(() => undefined)
  if (status !== 401) return {email: s.email, replica: await replicaOf(s.email)}
  deleteCookie(COOKIE, {path: '/'})
  return null
}

export async function signIn({email, password, code}: SignIn): Promise<SignInResult> {
  const e2e = process.env.BARKEVER_E2E === '1'
  const res = await auth('/login', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email: email.trim(), password, ...(code?.trim() && {totp_code: code.trim()})}),
  })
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
    const accountEmail = body.user?.email
    keep({email: usableEmail(accountEmail) ? accountEmail : email.trim().toLowerCase(), token: body.token})
    return {ok: true}
  }
  const why = body?.error?.code
  if (why === 'mfa_required') return {ok: false, mfa: true, message: code ? 'That code didn’t work. Try the next one.' : 'Enter the code from your authenticator app.'}
  if (why === 'invalid_credentials') return {ok: false, mfa: false, message: 'That email and password don’t match.'}
  return {ok: false, mfa: false, message: `Barkpark could not sign you in (${res.status}).`}
}

function keep(s: Omit<Session, 'exp'>) {
  const session: Session = {...s, exp: Math.floor(Date.now() / 1000) + MAX_AGE}
  setCookie(COOKIE, seal(session, sessionSecret()), {httpOnly: true, sameSite: 'lax', secure: import.meta.env.PROD, path: '/', maxAge: MAX_AGE})
}

export const startInBrowser = (): Promise<Started> => start()

export const cancelInBrowser = (flow: string): BrowserStep => cancel(flow)

export const pollInBrowser = (flow: string): Promise<BrowserStep> => poll(flow, (email, token) => keep({email, token, kind: 'app'}))

const failure = (e: unknown) => (e instanceof Error ? e.name : 'error')

const endSession = (token: string): Promise<string | undefined> =>
  auth('/logout', {method: 'DELETE', headers: {authorization: `Bearer ${token}`}}).then((res) => (void res.body?.cancel(), res.ok ? undefined : `HTTP ${res.status}`), failure)

// How long the sign-out answer waits for Barkpark to end the session. The cookie is deleted
// before this wait, and the answer goes out when Barkpark confirms or when this runs out,
// whichever comes first; a slower Barkpark call carries on after the answer under its own
// 10 s abort. Keep this well under POST_LIMIT_MS in ui/SignOut.tsx (10 s), so a hung
// Barkpark can never make the browser give up before the cookie deletion reaches it.
export const UPSTREAM_WAIT_MS = 3000

export async function signOut(wait = UPSTREAM_WAIT_MS) {
  const s = readSession()
  deleteCookie(COOKIE, {path: '/'})
  if (!s) return
  const what = s.kind === 'app' ? 'revoked the app token' : 'ended the session'
  const ended = (s.kind === 'app' ? revoke(s.token) : endSession(s.token)).then((why) => {
    if (why) console.warn(`[session] sign-out: this browser is signed out, but Barkpark has not confirmed it ${what} (${why})`)
  })
  let stop = () => {}
  const waited = new Promise<void>((done) => {
    const id = setTimeout(done, wait)
    stop = () => clearTimeout(id)
  })
  await Promise.race([ended, waited])
  stop()
}
