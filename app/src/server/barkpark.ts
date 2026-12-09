import '@tanstack/react-start/server-only'
import {barkparkConfig} from './config'
import {sessionToken, sharedToken} from './session'

const SCOPED_PATH = /^\/v1\/(?:data\/(?:query|mutate|listen)|prefs)(?:\/[\w-]+(?:\.[\w-]+)*)+$/
const config = () => barkparkConfig()

export const dataset = () => config().dataset
export const origin = () => config().origin

export class BarkparkError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function token(): string {
  const t = sessionToken() ?? (sharedToken() ? config().token() : undefined)
  if (!t) throw new BarkparkError(401, 'not signed in')
  return t
}

export function bpFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!SCOPED_PATH.test(path.split('?', 1)[0])) {
    throw new BarkparkError(400, 'Barkever only sends scoped data and preference requests.')
  }
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${token()}`)
  headers.set('x-requested-with', 'barkever')
  if (init.body) headers.set('content-type', 'application/json')
  return fetch(`${config().base}${path}`, {...init, headers, redirect: 'error'})
}

export async function bpJson<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await bpFetch(path, {method, body: body === undefined ? undefined : JSON.stringify(body), signal})
  const request = `${method} ${path.split('?')[0]}`
  if (!res.ok) throw new BarkparkError(res.status, `Barkpark ${res.status} on ${request}`)
  try {
    return await res.json() as T
  } catch {
    signal?.throwIfAborted()
    throw new BarkparkError(502, `Barkpark returned invalid JSON on ${request}`)
  }
}
