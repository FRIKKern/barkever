import '@tanstack/react-start/server-only'
import {createHash, randomBytes} from 'node:crypto'
import {deleteCookie, getCookie, setCookie, setResponseHeader} from '@tanstack/react-start/server'
import {offlineSession} from '../lib/offline-session.ts'
import {replicaName} from '../replica/name.ts'
import {seal, unseal} from './seal'
import {barkparkConfig} from './config.ts'
import {requireProductionDenial} from './e2e-isolation.ts'
import {appTokenStatus, cancel, poll, revoke, start, type Polled, type Started} from './browser-sign-in.ts'

export const COOKIE = 'bk_session'
const MAX_AGE = 60 * 60 * 24 * 30

type Session = {email: string; token: string; exp: number; kind?: 'app'}
type SignedSession = Session & {sealed: string}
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

function readSession(): SignedSession | undefined {
  const raw = getCookie(COOKIE)
  const s = raw ? unseal<Session>(raw, sessionSecret()) : undefined
  return raw && s && usableEmail(s.email) && usableToken(s.token) && Number.isSafeInteger(s.exp) && s.exp * 1000 > Date.now() ? {...s, sealed: raw} : undefined
}

export const sessionToken = () => readSession()?.token

const auth = async (path: string, init: RequestInit = {}) =>
  fetch(`${barkparkConfig().origin}/v1/auth${path}`, {...init, redirect: 'error', signal: AbortSignal.timeout(10_000)})

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const accepted = (status: number | undefined) => status !== undefined && status >= 200 && status < 300
const denied = (status: number | undefined) => status === 401 || status === 403
const cookieOptions = {path: '/', sameSite: 'lax'} as const

function shellOwner(s: Session, sealed: string) {
  const {origin, workspace, dataset} = barkparkConfig()
  const scope = digest(JSON.stringify([origin, workspace, dataset, s.email]))
  return `${scope}.${digest(sealed)}.${s.exp}`
}

function advertise(s: Session, sealed: string) {
  const owner = shellOwner(s, sealed)
  setResponseHeader(offlineSession.header, owner)
  setResponseHeader('cache-control', 'private, no-store')
  if (getCookie(offlineSession.cookie) !== owner) {
    setCookie(offlineSession.cookie, owner, {...cookieOptions, secure: import.meta.env.PROD, expires: new Date(s.exp * 1000)})
  }
}

function clearSession() {
  deleteCookie(COOKIE, cookieOptions)
  deleteCookie(offlineSession.cookie, cookieOptions)
  setResponseHeader(offlineSession.header, 'ended')
  setResponseHeader('cache-control', 'private, no-store')
}

async function describe(email: string | null): Promise<Me> {
  return {email, replica: await replicaName(email, barkparkConfig().dataset)}
}

export async function whoAmI(): Promise<Me> {
  setResponseHeader('cache-control', 'private, no-store')
  if (sharedToken()) return describe(null)
  const s = readSession()
  if (!s) {
    setResponseHeader(offlineSession.header, 'ended')
    return null
  }
  const status = await (s.kind === 'app' ? appTokenStatus(s.token) : auth('/me', {headers: {authorization: `Bearer ${s.token}`}}).then((res) => res.status)).catch(() => undefined)
  if (denied(status)) {
    clearSession()
    return null
  }
  if (accepted(status)) advertise(s, s.sealed)
  return describe(s.email)
}

export async function checkOfflineSession(): Promise<Response> {
  const s = readSession()
  const headers = {'cache-control': 'private, no-store'}
  if (!s) return new Response(null, {status: 401, headers})
  const status = await appTokenStatus(s.token).catch(() => undefined)
  if (denied(status)) return new Response(null, {status, headers})
  if (!accepted(status)) return new Response(null, {status: 503, headers})
  return new Response(null, {status: 204, headers: {...headers, [offlineSession.header]: shellOwner(s, s.sealed)}})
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
  const sealed = seal(session, sessionSecret())
  setCookie(COOKIE, sealed, {...cookieOptions, httpOnly: true, secure: import.meta.env.PROD, maxAge: MAX_AGE})
  advertise(session, sealed)
}

export const startInBrowser = (): Promise<Started> => start()

export const cancelInBrowser = (flow: string): BrowserStep => cancel(flow)

export const pollInBrowser = (flow: string): Promise<BrowserStep> => poll(flow, (email, token) => keep({email, token, kind: 'app'}))

const endSession = (token: string) => auth('/logout', {method: 'DELETE', headers: {authorization: `Bearer ${token}`}}).catch(() => undefined)

export async function signOut() {
  const s = readSession()
  clearSession()
  if (s) await (s.kind === 'app' ? revoke(s.token) : endSession(s.token))
}
