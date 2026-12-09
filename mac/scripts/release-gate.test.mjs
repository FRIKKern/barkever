import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {AD_HOC_ENTITLEMENTS, ENTITLEMENTS} from './signing.mjs'
import {API_KEY, APPLE_ID, CERTIFICATE, releaseGate} from './release-gate.mjs'

const filled = (names, value = 'synthetic-value') => Object.fromEntries(names.map((name) => [name, value]))
const gateScript = fileURLToPath(new URL('./release-gate.mjs', import.meta.url))
const keys = (plist) => [...readFileSync(plist, 'utf8').matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1])

test('with no secrets the release stays ad hoc and names every missing secret in a notice', () => {
  const gate = releaseGate({})
  assert.equal(gate.sign, false)
  assert.equal(gate.notary, '')
  assert.match(gate.says, /^::notice title=Release stays ad hoc::.*stays ad-hoc signed/)
  for (const name of [...CERTIFICATE, ...API_KEY, ...APPLE_ID]) assert.ok(gate.says.includes(name), name)
})

test('the API key wins over the Apple ID, and the Apple ID is the fallback', () => {
  assert.deepEqual(releaseGate({...filled(CERTIFICATE), ...filled(API_KEY), ...filled(APPLE_ID)}).notary, 'api-key')
  assert.deepEqual(releaseGate({...filled(CERTIFICATE), ...filled(APPLE_ID)}).notary, 'apple-id')
  assert.equal(releaseGate({...filled(CERTIFICATE), ...filled(API_KEY)}).sign, true)
})

test('blank or partial secrets skip and list only what is missing, never a value', () => {
  const env = {...filled(CERTIFICATE.slice(0, 2), 'pelle-secret'), MACOS_CERT_PASSWORD: '  ', ...filled(API_KEY.slice(1), 'pelle-secret')}
  const gate = releaseGate(env)
  assert.equal(gate.sign, false)
  assert.equal(gate.says.includes('pelle-secret'), false)
  assert.match(gate.says, /Missing secrets: MACOS_CERT_PASSWORD; ASC_KEY_P8_BASE64 \(or instead APPLE_ID, APPLE_APP_PASSWORD\)\./)
  assert.equal(releaseGate({...filled(API_KEY)}).says.includes('ASC_KEY_ID'), false)
  assert.equal(releaseGate({...filled(CERTIFICATE), ...filled(API_KEY.slice(1))}).sign, false)
})

test('run with secrets unset, the gate prints the notice, exits 0 and tells the workflow not to sign', () => {
  const dir = mkdtempSync(join(tmpdir(), 'barkever-release-gate-'))
  try {
    const output = join(dir, 'output')
    const run = spawnSync(process.execPath, [gateScript], {env: {PATH: process.env.PATH, GITHUB_OUTPUT: output}, encoding: 'utf8'})
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /^::notice title=Release stays ad hoc::/)
    assert.equal(readFileSync(output, 'utf8'), 'sign=false\nnotary=\n')
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('Developer ID builds keep library validation; only ad hoc builds turn it off', () => {
  const runtime = ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory']
  assert.deepEqual(keys(ENTITLEMENTS), runtime)
  assert.deepEqual(keys(AD_HOC_ENTITLEMENTS), [...runtime, 'com.apple.security.cs.disable-library-validation'])
})
