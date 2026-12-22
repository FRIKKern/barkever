export const E2E_WORKSPACE = 'barkever-test'
export const E2E_PROJECT = 'default'
export const PRODUCTION_REFUSALS = [403, 404]

export function requireTestScope(workspace: string | undefined, project: string | undefined): void {
  if (workspace !== E2E_WORKSPACE || project !== E2E_PROJECT) throw new Error('E2E requires the barkever-test/default workspace and project')
}

export function testDataset(dataset: string | undefined): string {
  if (!dataset || !/^(?:(?:e2e|j10)-[\d-]+|probe-p3[gh]-[\w-]+|probe-history-\d+)$/.test(dataset)) {
    throw new Error('E2E requires an e2e-, j10-, probe-p3g-, probe-p3h- or probe-history- test dataset')
  }
  return dataset
}

export async function requireProductionDenial(origin: string, token: string): Promise<void> {
  const query = new URLSearchParams({limit: '1', fields: '_none', 'filter[_id][in]': 'barkever-e2e-isolation-check'})
  const res = await fetch(`${origin}/w/barkever/p/default/v1/data/query/production/note?${query}`, {
    method: 'HEAD',
    headers: {authorization: `Bearer ${token}`, accept: 'application/json', 'x-requested-with': 'barkever'},
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  })
  if (!PRODUCTION_REFUSALS.includes(res.status)) throw new Error(`E2E requires Barkpark to refuse access to barkever/production with 403 or 404 (received ${res.status})`)
}

export async function signInToken(origin: string, email: string, password: string): Promise<string> {
  const res = await fetch(`${origin}/v1/auth/login`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({email, password}),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  const token = ((await res.json().catch(() => null)) as {token?: unknown} | null)?.token
  if (!res.ok || typeof token !== 'string' || !token) throw new Error(`E2E sign-in failed: Barkpark ${res.status}`)
  return token
}

export const signOutToken = (origin: string, token: string) =>
  fetch(`${origin}/v1/auth/logout`, {method: 'DELETE', headers: {authorization: `Bearer ${token}`}, redirect: 'error', signal: AbortSignal.timeout(10_000)}).then(
    (res) => res.body?.cancel(),
    () => undefined,
  )

const headers = (token: string) => ({authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-requested-with': 'barkever'})

export function testDataFetch(origin: string, path: string, init: RequestInit, token: string): Promise<Response> {
  const {pathname, search} = new URL(path, 'http://e2e.invalid')
  testDataset(/^\/v1\/(?:data\/(?:query|mutate|publish-review)|datasets|schemas|prefs)\/([^/]+)/.exec(pathname)?.[1])
  if (!token) throw new Error('E2E data requests require a token')
  return fetch(`${origin}/w/${E2E_WORKSPACE}/p/${E2E_PROJECT}${pathname}${search}`, {
    signal: AbortSignal.timeout(60_000),
    ...init,
    headers: headers(token),
    redirect: 'error',
  })
}

export function listTestDatasets(origin: string, token: string): Promise<Response> {
  return fetch(`${origin}/api/workspaces/${E2E_WORKSPACE}/projects/${E2E_PROJECT}/datasets`, {headers: headers(token), redirect: 'error', signal: AbortSignal.timeout(10_000)})
}
