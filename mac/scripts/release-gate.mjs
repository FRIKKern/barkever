#!/usr/bin/env node
import {appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

export const CERTIFICATE = ['APPLE_TEAM_ID', 'MACOS_CERT_P12_BASE64', 'MACOS_CERT_PASSWORD']
export const API_KEY = ['ASC_KEY_P8_BASE64', 'ASC_KEY_ID', 'ASC_ISSUER_ID']
export const APPLE_ID = ['APPLE_ID', 'APPLE_APP_PASSWORD']

export function releaseGate(env) {
  const missing = (names) => names.filter((name) => env[`HAS_${name}`] !== 'true')
  const notary = !missing(API_KEY).length ? 'api-key' : !missing(APPLE_ID).length ? 'apple-id' : ''
  const lacking = missing(CERTIFICATE)
  if (!lacking.length && notary) return {sign: true, notary, says: `Signing with Developer ID and notarising with the ${notary === 'api-key' ? 'App Store Connect API key' : 'Apple ID app-specific password'}.`}
  const notaryGap = notary ? '' : `${missing(API_KEY).join(', ')} (or instead ${missing(APPLE_ID).join(', ')})`
  const list = [lacking.join(', '), notaryGap].filter(Boolean).join('; ')
  return {sign: false, notary: '', says: `::notice title=Release stays ad hoc::Developer ID signing and notarisation skipped, so this build stays ad-hoc signed. Missing secrets: ${list}. See RELEASING.md.`}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gate = releaseGate(process.env)
  console.log(gate.says)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sign=${gate.sign}\nnotary=${gate.notary}\n`)
}
