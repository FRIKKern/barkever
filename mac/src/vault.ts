import {randomBytes, randomUUID} from 'node:crypto'
import {closeSync, linkSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs'

export type Box = {encryptString(plain: string): Buffer; decryptString(sealed: Buffer): string}
type Contents = {secret: string; session?: string}

const code = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code

function read(file: string, box: Box): Contents | undefined {
  let sealed: Buffer
  try {
    sealed = readFileSync(file)
  } catch (cause) {
    if (code(cause) === 'ENOENT') return undefined
    throw new Error('Could not read vault.bin. Check its file permissions.', {cause})
  }
  try {
    const v = JSON.parse(box.decryptString(sealed)) as Contents | null
    if (!v || typeof v.secret !== 'string' || v.secret.length < 32 || (v.session !== undefined && typeof v.session !== 'string'))
      throw new Error('Invalid vault contents')
    return v
  } catch (cause) {
    throw new Error('Could not unlock vault.bin. Check the macOS Keychain or restore the vault from a backup.', {cause})
  }
}

function write(file: string, box: Box, v: Contents, replace: boolean) {
  const sealed = box.encryptString(JSON.stringify(v))
  const next = `${file}.${randomUUID()}.next`
  const fd = openSync(next, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, sealed, {flush: true})
    } finally {
      closeSync(fd)
    }
    if (replace) {
      renameSync(next, file)
      return
    }
    linkSync(next, file)
  } catch (cause) {
    try {
      unlinkSync(next)
    } catch {}
    throw cause
  }
  unlinkSync(next)
}

function create(file: string, box: Box): Contents {
  const v = {secret: randomBytes(32).toString('base64url')}
  try {
    write(file, box, v, false)
    return v
  } catch (cause) {
    if (code(cause) === 'EEXIST') {
      const found = read(file, box)
      if (found) return found
    }
    throw new Error('Could not create vault.bin. Check the profile storage and Keychain.', {cause})
  }
}

export function openVault(file: string, box: Box) {
  let v = read(file, box) ?? create(file, box)
  return {
    secret: v.secret,
    session: () => v.session,
    keep(session: string | null) {
      if (v.session === (session || undefined)) return
      const next = session ? {...v, session} : {secret: v.secret}
      write(file, box, next, true)
      v = next
    },
  }
}

export type Vault = ReturnType<typeof openVault>
