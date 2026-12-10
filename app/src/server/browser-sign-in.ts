import {randomBytes} from 'node:crypto'
import {hostname} from 'node:os'
import {barkparkConfig} from './config.ts'
import {requireProductionDenial} from './e2e-isolation.ts'

export type Why = 'denied' | 'expired' | 'cancelled' | 'offline' | 'failed'
export type Stopped = {state: 'stopped'; why: Why; message: string}
export type Waiting = {state: 'waiting'; every: number; offline: boolean}
export type Started = {state: 'started'; flow: string; code: string; url: string; every: number} | Stopped
export type Approved = {state: 'approved'; email: string; token: string}
export type Polled = Waiting | Approved | Stopped

type Flow = {id: string; device: string; expires: number; every: number; next: number}
type Reply = {status: number; ok: boolean; body: Record<string, unknown>}

const BACK_OFF_S = 5
const CALL_MS = 10_000
const PROBE = new URLSearchParams({limit: '1', fields: '_none'})

const MESSAGES: Record<Exclude<Why, 'failed'>, string> = {
  denied: 'Barkpark didn’t approve this sign-in. It was declined in the browser, or the code stopped working.',
  expired: 'The code expired before it was approved. Try again for a new one.',
  cancelled: 'Sign-in cancelled.',
  offline: 'Can’t reach Barkpark. Check your connection, then try again.',
}

const stop = (why: Why, message = MESSAGES[why as Exclude<Why, 'failed'>]): Stopped => ({state: 'stopped', why, message})
const failed = (message: string) => stop('failed', message)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const usableToken = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9._~+/-]+=*$/i.test(v)

let flow: Flow | undefined

export function trustedPage(raw: unknown, cloud: string): string | undefined {
  const page = typeof raw === 'string' ? URL.parse(raw) : null
  const api = new URL(cloud)
  if (!page || page.username || page.password || page.protocol !== api.protocol) return undefined
  return [api.host, api.host.replace(/^api\./, '')].includes(page.host) ? page.href : undefined
}

async function call(url: string, init: RequestInit & {json?: unknown; bearer?: string} = {}): Promise<Reply> {
  const {json, bearer, ...rest} = init
  const headers = new Headers(rest.headers)
  headers.set('accept', 'application/json')
  if (bearer) headers.set('authorization', `Bearer ${bearer}`)
  if (json !== undefined) headers.set('content-type', 'application/json')
  const res = await fetch(url, {...rest, headers, body: json === undefined ? undefined : JSON.stringify(json), redirect: 'error', signal: AbortSignal.timeout(CALL_MS)})
  const body = (await res.json().catch(() => null)) as unknown
  return {status: res.status, ok: res.ok, body: body && typeof body === 'object' ? (body as Record<string, unknown>) : {}}
}

export async function start(): Promise<Started> {
  flow = undefined
  const {cloud} = barkparkConfig()
  let res: Reply
  try {
    res = await call(`${cloud}/v1/auth/device/start`, {method: 'POST', json: {client_name: `Barkever on ${hostname()}`}})
  } catch {
    return stop('offline')
  }
  if (res.status === 429) return failed('Too many sign-ins just now. Wait a minute, then try again.')
  if (!res.ok) return failed(`Barkpark could not start a sign-in (${res.status}). Try again.`)
  const {device_code: device, user_code: code, verification_uri: bare, verification_uri_complete: complete, interval, expires_in: ttl} = res.body
  const url = trustedPage(complete || bare, cloud)
  if (!url) return failed('Barkpark sent a sign-in page this app does not trust, so it was not opened.')
  if (!text(device) || !text(code)) return failed('Barkpark sent an incomplete sign-in. Try again.')
  const every = Number.isInteger(interval) && (interval as number) > 0 ? (interval as number) : BACK_OFF_S
  const now = Date.now()
  const expires = now + (Number.isInteger(ttl) && (ttl as number) > 0 ? (ttl as number) : 600) * 1000
  flow = {id: randomBytes(16).toString('base64url'), device: text(device), expires, every, next: now + every * 1000}
  return {state: 'started', flow: flow.id, code: text(code), url, every}
}

export function cancel(id: string): Stopped {
  if (flow?.id === id) flow = undefined
  return stop('cancelled')
}

export async function poll(id: string): Promise<Polled> {
  const f = flow
  if (!f || f.id !== id) return stop('cancelled')
  const now = Date.now()
  if (now >= f.expires) return end(f, stop('expired'))
  const waiting = (offline: boolean): Waiting => ({state: 'waiting', every: f.every, offline})
  const slower = (offline: boolean) => {
    f.every += BACK_OFF_S
    f.next = now + f.every * 1000
    return waiting(offline)
  }
  if (now < f.next) return waiting(false)
  f.next = now + f.every * 1000
  let res: Reply
  try {
    res = await call(`${barkparkConfig().cloud}/v1/auth/device/poll`, {method: 'POST', json: {device_code: f.device}})
  } catch {
    return slower(true)
  }
  const code = text(res.body.error)
  if (res.ok && res.body.status === 'pending') return waiting(false)
  if (res.ok && usableToken(res.body.token)) return end(f, await exchange(res.body.token))
  if (code === 'authorization_pending') return waiting(false)
  if (code === 'slow_down') return slower(false)
  if (code === 'expired_token') return end(f, stop('expired'))
  if (res.status === 404 || code === 'expired_or_invalid' || code === 'access_denied') return end(f, stop(Date.now() >= f.expires ? 'expired' : 'denied'))
  return slower(true)
}

function end<T extends Polled>(f: Flow, result: T): T {
  if (flow === f) flow = undefined
  return result
}

async function exchange(session: string): Promise<Approved | Stopped> {
  const {cloud, origin} = barkparkConfig()
  const host = new URL(origin).host
  try {
    const me = await call(`${cloud}/v1/me`, {bearer: session})
    const email = text((me.body.user as {email?: unknown} | undefined)?.email)
    if (!me.ok || !email) return failed(`Barkpark could not say who signed in (${me.status}). Try again.`)
    const fleet = await call(`${cloud}/v1/barkparks?scope=all`, {bearer: session})
    const rows = Array.isArray(fleet.body.barkparks) ? (fleet.body.barkparks as Record<string, unknown>[]) : []
    const box = rows.find((r) => URL.parse(text(r?.url))?.origin === origin || text(r?.host) === host)
    if (!fleet.ok || !box || !text(box.id)) return failed(`${email} has no access to ${host} through Barkpark Cloud. Use email and password instead.`)
    const team = text((box.team as {id?: unknown} | null | undefined)?.id)
    const minted = await call(`${cloud}/v1/barkparks/${encodeURIComponent(text(box.id))}/app-token`, {method: 'POST', bearer: session, json: {}, headers: team ? {'x-barkpark-team': team} : {}})
    if (!minted.ok || !usableToken(minted.body.token)) return failed(mintRefusal(minted, host))
    const token = minted.body.token
    const open = await reachable(token).catch(async (cause: unknown) => {
      await revoke(token)
      throw cause
    })
    if (!open) {
      await revoke(token)
      return failed(`Barkpark Cloud signed in ${email}, but it can’t open the Barkever notes on ${host} yet. Use email and password for now.`)
    }
    return {state: 'approved', email, token}
  } catch {
    return stop('offline', 'Lost the connection to Barkpark while finishing sign-in. Try again.')
  } finally {
    await call(`${cloud}/v1/auth/logout`, {method: 'DELETE', bearer: session}).catch(() => undefined)
  }
}

function mintRefusal(res: Reply, host: string): string {
  const code = text(res.body.error)
  if (res.status === 429) return 'Too many sign-ins just now. Wait a minute, then try again.'
  if (code === 'suspended') return `${host} is suspended, so Barkpark Cloud can’t sign you in to it.`
  if (code === 'app_token_unsupported' || code === 'no_admin_token' || res.status === 404) return `Barkpark Cloud can’t sign this app in to ${host} yet. Use email and password instead.`
  return `Barkpark could not finish signing you in (${res.status}). Try again.`
}

export async function appTokenStatus(token: string): Promise<number> {
  const {base, dataset} = barkparkConfig()
  const res = await fetch(`${base}/v1/data/query/${dataset}/note?${PROBE}`, {
    method: 'HEAD',
    headers: {authorization: `Bearer ${token}`, accept: 'application/json', 'x-requested-with': 'barkever'},
    redirect: 'manual',
    signal: AbortSignal.timeout(CALL_MS),
  })
  return res.status
}

async function reachable(token: string): Promise<boolean> {
  const status = await appTokenStatus(token)
  if (status < 200 || status > 299) return false
  if (process.env.BARKEVER_E2E !== '1') return true
  return requireProductionDenial(barkparkConfig().origin, token).then(() => true, () => false)
}

export const revoke = (token: string) =>
  fetch(`${barkparkConfig().origin}/v1/auth/app-tokens/current`, {method: 'DELETE', headers: {authorization: `Bearer ${token}`}, redirect: 'error', signal: AbortSignal.timeout(CALL_MS)}).then(
    (res) => void res.body?.cancel(),
    () => undefined,
  )
