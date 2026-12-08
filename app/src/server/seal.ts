import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'node:crypto'

const VERSION = 'v1'
const key = (secret: string) => createHash('sha256').update(`barkever session ${VERSION}\0${secret}`).digest()

export function seal(data: object, secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return [VERSION, ...[iv, body, cipher.getAuthTag()].map((b) => b.toString('base64url'))].join('.')
}

export function unseal<T>(sealed: string, secret: string): T | undefined {
  const [version, ...encoded] = sealed.split('.')
  if (version !== VERSION || encoded.length !== 3) return undefined
  const [iv, body, tag] = encoded.map((part) => Buffer.from(part, 'base64url'))
  if (iv.length !== 12 || !body.length || tag.length !== 16) return undefined
  if ([iv, body, tag].some((part, i) => part.toString('base64url') !== encoded[i])) return undefined
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(secret), iv, {authTagLength: 16})
    decipher.setAuthTag(tag)
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')) as T
  } catch {
    return undefined
  }
}
