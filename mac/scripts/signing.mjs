import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {runApple, verifyDmg} from './signature.mjs'

export const NOTARY_PROFILE = 'barkever-notary'
const PREFIX = 'Developer ID Application: '
const DEVELOPER_ID = /^[ \t]*\d+\) ([0-9a-fA-F]{40}) "Developer ID Application: (.+)"[ \t]*\r?$/gm
const APPLE_ID = {APPLE_ID: '--apple-id', APPLE_APP_SPECIFIC_PASSWORD: '--password', APPLE_TEAM_ID: '--team-id'}
const API_KEY = {APPLE_API_KEY: '--key', APPLE_API_KEY_ID: '--key-id', APPLE_API_ISSUER: '--issuer'}
const PROFILE = {APPLE_KEYCHAIN_PROFILE: '--keychain-profile', APPLE_KEYCHAIN: '--keychain'}
const SIGN_HOOK = fileURLToPath(import.meta.url)
export const ENTITLEMENTS = fileURLToPath(new URL('../entitlements.plist', import.meta.url))
export const AD_HOC_ENTITLEMENTS = fileURLToPath(new URL('../entitlements.ad-hoc.plist', import.meta.url))
const entitled = (plist) => ({entitlements: plist, entitlementsInherit: plist})

export function developerIds(findIdentity) {
  const byHash = new Map()
  for (const [, fingerprint, name] of findIdentity.matchAll(DEVELOPER_ID)) {
    const hash = fingerprint.toUpperCase()
    byHash.set(hash, {hash, name})
  }
  return [...byHash.values()]
}

export function keychainDeveloperIds() {
  const {stdout} = runApple('security', ['find-identity', '-v', '-p', 'codesigning'])
  return developerIds(stdout)
}

const listed = (ids) => ids.map((id) => `${id.name} ${id.hash}`).join(' | ') || 'none'

function identityFrom(env, ids) {
  if (env.CSC_LINK !== undefined) throw new Error('CSC_LINK is not supported: put the Developer ID Application identity in the login keychain instead')
  if (env.CSC_NAME !== undefined) {
    const name = env.CSC_NAME.startsWith(PREFIX) ? env.CSC_NAME.slice(PREFIX.length) : env.CSC_NAME
    const matches = ids.filter((id) => id.name === name || id.hash === env.CSC_NAME.toUpperCase())
    if (matches.length !== 1)
      throw new Error(`CSC_NAME="${env.CSC_NAME}" matches ${matches.length} Developer ID Application identities in the keychain; give one exact name or SHA-1: ${listed(ids)}`)
    return {...matches[0], from: 'CSC_NAME'}
  }
  if (ids.length > 1) throw new Error(`${ids.length} Developer ID Application identities in the keychain; pick one with CSC_NAME="<name or SHA-1>": ${listed(ids)}`)
  return ids.length ? {...ids[0], from: 'the keychain'} : null
}

export function rehearsalIdentity(env, flag) {
  if (flag === '--release' && env.CSC_NAME === undefined) throw new Error('Release rehearsal requires CSC_NAME with a Developer ID Application name or SHA-1')
  if (flag === '--ad-hoc') {
    if (env.CSC_NAME !== undefined) throw new Error('--ad-hoc conflicts with CSC_NAME')
    return '-'
  }
  return identityFrom(env, keychainDeveloperIds())?.hash ?? '-'
}

function notaryFrom(env) {
  const modes = [APPLE_ID, API_KEY, PROFILE].filter((mode) => Object.keys(mode).some((name) => env[name] !== undefined))
  if (modes.length > 1) throw new Error('Choose one notarization credential set: Apple ID, API key, or keychain profile')
  const mode = modes[0] ?? PROFILE
  const values = mode === PROFILE ? {APPLE_KEYCHAIN_PROFILE: env.APPLE_KEYCHAIN_PROFILE ?? NOTARY_PROFILE, APPLE_KEYCHAIN: env.APPLE_KEYCHAIN} : env
  const entries = Object.entries(mode).filter(([name]) => name !== 'APPLE_KEYCHAIN' || values[name] !== undefined)
  const missing = entries.filter(([name]) => !values[name]?.trim()).map(([name]) => name)
  if (missing.length) throw new Error(`Missing notarization credentials: ${missing.join(', ')}`)
  return entries.flatMap(([name, flag]) => [flag, values[name]])
}

export function signing(env, ids, {release = false} = {}) {
  if (release && env.CSC_NAME === undefined) throw new Error('Release signing requires CSC_NAME with a Developer ID Application name or SHA-1')
  const identity = identityFrom(env, ids)
  if (!identity) {
    return {
      config: {mac: {identity: '-', hardenedRuntime: true, ...entitled(AD_HOC_ENTITLEMENTS), notarize: false, sign: SIGN_HOOK}},
      env: {CSC_FOR_PULL_REQUEST: 'true'},
      says: 'Signing ad hoc: no Developer ID Application identity in the keychain and no CSC_NAME.',
    }
  }
  return {
    config: {forceCodeSigning: true, mac: {identity: identity.hash, hardenedRuntime: true, ...entitled(ENTITLEMENTS), notarize: false, sign: SIGN_HOOK}},
    env: {CSC_FOR_PULL_REQUEST: 'false'},
    notaryArgs: notaryFrom(env),
    says: `Signing with Developer ID ${identity.name} (${identity.hash}) from ${identity.from}; notarizing the DMG.`,
  }
}

export function sign(options, {platformSpecificBuildOptions}, signApp = signWithElectronBuilder) {
  const identity = platformSpecificBuildOptions.identity
  if (identity !== '-' && (!/^[0-9A-F]{40}$/.test(identity) || options.identity !== identity)) {
    throw new Error('Electron-builder did not resolve the selected Developer ID SHA-1')
  }
  return signApp({...options, identity, identityValidation: false})
}

function signWithElectronBuilder(options) {
  const require = createRequire(import.meta.url)
  const fromBuilder = createRequire(require.resolve('electron-builder/package.json'))
  return fromBuilder('app-builder-lib/out/codeSign/macCodeSign.js').sign(options)
}

const SUBMISSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function printNotaryLog(id, notaryArgs, run) {
  try {
    console.error(run('xcrun', ['notarytool', 'log', id, ...notaryArgs], {sensitive: true}).stdout)
  } catch {
    console.error(`notarytool could not fetch the log for submission ${id}`)
  }
}

export function notarizeDmg(dmg, hash, notaryArgs, run = runApple) {
  run('codesign', ['--sign', hash, '--timestamp', dmg])
  const submitted = run('xcrun', ['notarytool', 'submit', dmg, '--wait', '--output-format', 'json', ...notaryArgs], {sensitive: true, anyExit: true})
  let response
  try {
    response = JSON.parse(submitted.stdout)
  } catch {}
  const {id, status} = response ?? {}
  if (typeof id === 'string' && SUBMISSION.test(id) && typeof status === 'string' && status !== 'Accepted') {
    printNotaryLog(id, notaryArgs, run)
    throw new Error(`notarytool did not accept the DMG: submission ${id} is ${status}`)
  }
  if (submitted.status !== 0) throw new Error('xcrun notarytool failed')
  if (response === undefined) throw new Error('notarytool returned an invalid response')
  if (status !== 'Accepted') throw new Error('notarytool did not accept the DMG')
  run('xcrun', ['stapler', 'staple', dmg])
  verifyDmg(dmg, hash, run)
}
