export const COOKIE = 'bk_session'

export type Kept = {header: string; session: string | null}

const lifetime = /^(max-age|expires)\s*(?:=\s*(.*))?$/i

export function memoryOnly(setCookie: string, now = Date.now()): Kept | undefined {
  const [pair = '', ...attrs] = setCookie.split(';').map((s) => s.trim())
  const equals = pair.indexOf('=')
  if (equals < 0 || pair.slice(0, equals).trim() !== COOKIE) return undefined
  const value = pair.slice(equals + 1).trim()
  let maxAge: number | undefined
  let expires = NaN
  const kept: string[] = []
  for (const attr of attrs) {
    if (!attr) continue
    const match = lifetime.exec(attr)
    if (!match) kept.push(attr)
    else if (match[1]!.toLowerCase() === 'max-age') {
      maxAge = /^-?\d+$/.test(match[2] ?? '') ? Number(match[2]) : undefined
    } else {
      expires = Date.parse(match[2] ?? '')
    }
  }
  const expired = maxAge === undefined ? expires <= now : maxAge <= 0
  if (!value || expired) return {header: [`${COOKIE}=`, ...kept, 'Max-Age=0'].join('; '), session: null}
  return {header: [`${COOKIE}=${value}`, ...kept].join('; '), session: value}
}
