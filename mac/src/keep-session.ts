import {session} from 'electron'
import {COOKIE, memoryOnly} from './session-cookie.ts'
import type {Vault} from './vault.ts'

export async function keepSession(origin: string, vault: Vault): Promise<void> {
  const jar = session.defaultSession
  const value = vault.session()
  if (value) await jar.cookies.set({url: origin, name: COOKIE, value, path: '/', httpOnly: true, secure: true, sameSite: 'lax'})
  else await jar.cookies.remove(origin, COOKIE)
  jar.webRequest.onHeadersReceived({urls: [`${origin}/*`]}, (details, reply) => {
    const headers = {...details.responseHeaders}
    let next: string | null | undefined
    for (const key of Object.keys(headers).filter((k) => k.toLowerCase() === 'set-cookie'))
      headers[key] = headers[key]!.map((h) => {
        const kept = memoryOnly(h)
        if (!kept) return h
        next = kept.session
        return kept.header
      })
    try {
      if (next !== undefined) vault.keep(next)
    } catch {
      console.error('[session] Could not save vault.bin. Check the profile storage and Keychain.')
      return reply({cancel: true})
    }
    reply({responseHeaders: headers})
  })
}
