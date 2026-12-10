import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {load} from 'js-yaml'
import {AD_HOC_ENTITLEMENTS, ENTITLEMENTS} from './signing.mjs'
import {API_KEY, APPLE_ID, CERTIFICATE, releaseGate} from './release-gate.mjs'

const filled = (names, value = 'true') => Object.fromEntries(names.map((name) => [`HAS_${name}`, value]))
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

test('the gate sees presence only: anything but the string true is missing, and a value never shows', () => {
  const env = {...filled(CERTIFICATE.slice(0, 2)), HAS_MACOS_CERT_PASSWORD: 'false', ...filled(API_KEY.slice(1)), MACOS_CERT_PASSWORD: 'pelle-secret', ASC_KEY_P8_BASE64: 'pelle-secret'}
  const gate = releaseGate(env)
  assert.equal(gate.sign, false)
  assert.equal(gate.says.includes('pelle-secret'), false)
  assert.match(gate.says, /Missing secrets: MACOS_CERT_PASSWORD; ASC_KEY_P8_BASE64 \(or instead APPLE_ID, APPLE_APP_PASSWORD\)\./)
  assert.equal(releaseGate({...filled(API_KEY)}).says.includes('ASC_KEY_ID'), false)
  assert.equal(releaseGate({...filled(CERTIFICATE), ...filled(API_KEY.slice(1))}).sign, false)
  assert.equal(releaseGate({...filled(CERTIFICATE, 'TRUE'), ...filled(API_KEY, '1')}).sign, false)
  assert.equal(releaseGate({APPLE_TEAM_ID: 'x', MACOS_CERT_P12_BASE64: 'x', MACOS_CERT_PASSWORD: 'x', ASC_KEY_P8_BASE64: 'x', ASC_KEY_ID: 'x', ASC_ISSUER_ID: 'x'}).sign, false)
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

test('Developer ID builds keep library validation and only allow JIT; only ad hoc builds turn library validation off', () => {
  assert.deepEqual(keys(ENTITLEMENTS), ['com.apple.security.cs.allow-jit'])
  assert.deepEqual(keys(AD_HOC_ENTITLEMENTS), ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory', 'com.apple.security.cs.disable-library-validation'])
})

test('a -signtest tag uploads an artifact named DO-NOT-PUBLISH', () => {
  const release = load(readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'))
  const upload = release.jobs.sign.steps.filter((step) => /^actions\/upload-artifact@/.test(step.uses ?? ''))
  assert.equal(upload.length, 1)
  assert.equal(upload[0].with.name, "barkever-mac-${{ inputs.tag }}-${{ steps.gate.outputs.sign == 'true' && 'developer-id' || 'ad-hoc' }}${{ contains(inputs.tag, '-signtest') && '-DO-NOT-PUBLISH' || '' }}")
})

test('cleanup keeps going when the keychain commands fail and still removes every decoded file', () => {
  const release = load(readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'))
  const cleanup = release.jobs.sign.steps.at(-1)
  assert.equal(cleanup.if, 'always()')
  const root = mkdtempSync(join(tmpdir(), 'barkever-release-cleanup-'))
  try {
    const bin = join(root, 'bin')
    const signing = join(root, 'runner-temp', 'barkever-signing')
    mkdirSync(bin)
    mkdirSync(signing, {recursive: true})
    writeFileSync(join(bin, 'security'), `#!/bin/sh\necho "$*" >> "${join(root, 'security.log')}"\nexit 1\n`)
    chmodSync(join(bin, 'security'), 0o755)
    for (const file of ['keychains', 'signing.keychain-db', 'developer-id.p12', 'identity.pem', 'import.p12', 'notary.p8']) writeFileSync(join(signing, file), 'synthetic')
    const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', cleanup.run], {env: {PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: join(root, 'runner-temp')}, encoding: 'utf8'})
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(readFileSync(join(root, 'security.log'), 'utf8').trim().split('\n').map((line) => line.split(' ')[0]), ['list-keychains', 'delete-keychain'])
    assert.equal(existsSync(signing), false)
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
})
