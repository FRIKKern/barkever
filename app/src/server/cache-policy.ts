// Every response leaves the server with a cache policy.
//
// - Refusals and errors (status 400 and up) are `no-store`, so the browser never keeps one and "Try again" asks the
//   server again instead of replaying the old failure from its cache.
// - A response whose handler chose no policy is `private, no-store`: documents carry the signed-in account, and
//   server functions answer with notes, preferences and `whoAmI`.
// - A policy the handler chose for a successful response stays, e.g. `immutable` on content-addressed editor files.

const NO_STORE = /(^|,)\s*no-store\s*(,|$)/i

export const ERROR_POLICY = 'no-store'
export const PERSONAL_POLICY = 'private, no-store'

/** A refusal or error that is never cached. */
export const refusal = (body: BodyInit | null, status: number, headers?: HeadersInit): Response => {
  const h = new Headers(headers)
  h.set('cache-control', ERROR_POLICY)
  return new Response(body, {status, headers: h})
}

function policyFor(response: Response): string | undefined {
  const set = response.headers.get('cache-control')
  if (response.status >= 400) return set && NO_STORE.test(set) ? undefined : ERROR_POLICY
  return set ? undefined : PERSONAL_POLICY
}

export function withPolicy(response: Response): Response {
  const policy = policyFor(response)
  if (!policy) return response
  try {
    response.headers.set('cache-control', policy)
    return response
  } catch {
    // Response.redirect() and Response.error() have immutable headers.
    const headers = new Headers(response.headers)
    headers.set('cache-control', policy)
    return new Response(response.body, {status: response.status, statusText: response.statusText, headers})
  }
}

type Handler<A extends unknown[]> = (request: Request, ...rest: A) => Promise<Response> | Response

export function withCachePolicy<A extends unknown[]>(handler: Handler<A>): (request: Request, ...rest: A) => Promise<Response> {
  return async (request, ...rest) => {
    let response: Response
    try {
      response = await handler(request, ...rest)
    } catch (error) {
      console.error(error)
      response = new Response('Internal Server Error', {status: 500})
    }
    return withPolicy(response)
  }
}
