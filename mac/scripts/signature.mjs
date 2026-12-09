import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'

export const adHocDmgDigest = new URL('../node_modules/.barkever-ad-hoc-dmg-sha256', import.meta.url)

const DEVELOPER_ID = 'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'

export function runApple(cmd, args, {sensitive = false, anyExit = false, spawn = spawnSync} = {}) {
  const result = spawn(cmd, args, {encoding: 'utf8'})
  if (!result.error && (result.status === 0 || (anyExit && Number.isInteger(result.status)))) return result
  const detail = [result.error?.code, result.signal, result.stderr, result.stdout].filter(Boolean).join('\n').trim()
  throw new Error(`${cmd} ${args[0]} failed${!sensitive && detail ? `: ${detail}` : ''}`)
}

export function signedBy(codesignDv) {
  const flags = Number(/^CodeDirectory .*\bflags=(0x[0-9a-f]+)\b/im.exec(codesignDv)?.[1])
  const authority = /^Authority=(.+)$/m.exec(codesignDv)?.[1]
  const adHoc = !authority && Boolean(flags & 0x2) && /^Signature=adhoc\r?$/m.test(codesignDv)
  return {
    runtime: Boolean(flags & 0x10000),
    developerId: Boolean(authority?.startsWith('Developer ID Application: ')),
    adHoc,
    label: authority ?? (adHoc ? 'signed ad hoc' : 'unknown signature'),
  }
}

function verifyDeveloperId(path, hash, run) {
  if (typeof hash !== 'string' || !/^[0-9A-F]{40}$/.test(hash)) throw new Error('Expected a Developer ID Application SHA-1 fingerprint')
  run('codesign', ['--verify', '--strict', '-R', `=${DEVELOPER_ID} and certificate leaf = H"${hash}"`, path])
}

export function verifyApp(app, identity, run = runApple) {
  run('codesign', ['--verify', '--deep', '--strict', app])
  const {stdout, stderr} = run('codesign', ['-dv', '--verbose=2', app])
  const signer = signedBy(`${stdout}\n${stderr}`)
  if (!signer.runtime) throw new Error(`the app is ${signer.label} without the hardened runtime`)
  if (identity === '-') {
    if (!signer.adHoc) throw new Error(`expected an ad hoc app, the app is ${signer.label}`)
  } else {
    if (!signer.developerId) throw new Error(`expected a Developer ID Application signature, the app is ${signer.label}`)
    verifyDeveloperId(app, identity, run)
  }
  return signer.label
}

function assess(path, options, run) {
  const {stdout, stderr} = run('spctl', ['--assess', ...options, '--verbose', path])
  const sources = `${stdout}\n${stderr}`.split(/\r?\n/).filter((line) => line.startsWith('source='))
  if (sources.length !== 1 || sources[0] !== 'source=Notarized Developer ID') {
    throw new Error(`spctl did not report a notarized Developer ID for ${path}`)
  }
  return sources[0]
}

export function assessApp(app, run = runApple) {
  return assess(app, ['--type', 'execute'], run)
}

export function verifyDmg(dmg, hash, run = runApple) {
  verifyDeveloperId(dmg, hash, run)
  run('xcrun', ['stapler', 'validate', dmg])
  return assess(dmg, ['--type', 'open', '--context', 'context:primary-signature'], run)
}

export function verifyUnsignedDmg(dmg) {
  const result = spawnSync('codesign', ['-d', dmg], {encoding: 'utf8', env: {...process.env, LC_ALL: 'C'}})
  if (result.error || result.status !== 1 || result.stderr.trimEnd() !== `${dmg}: code object is not signed at all`) {
    throw new Error('expected an unsigned ad hoc DMG')
  }
}

export async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
