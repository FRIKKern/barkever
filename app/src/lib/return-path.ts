const HOME = '/'
const ORIGIN = 'http://barkever.invalid'
const UNSAFE = /\\|[\u0000-\u001f\u007f-\u009f]/

export function returnPath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || /\s/.test(raw) || UNSAFE.test(raw) || raw.length > 2048) return HOME
  for (let s = raw.split(/[?#]/, 1)[0], i = 0; ; i++) {
    if (i === 4 || s.startsWith('//') || UNSAFE.test(s)) return HOME
    const {pathname} = new URL(s, ORIGIN)
    if (pathname.startsWith('//') || pathname.toLowerCase().startsWith('/sign-')) return HOME
    let next: string
    try {
      next = decodeURIComponent(s)
    } catch {
      return HOME
    }
    if (next === s) return raw
    s = next
  }
}
