import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {NONE} from '../src/ai/messages.mjs'
import {bareImports, bundlePackages} from './bundle-imports.mjs'
import {installedClosure} from './installed.mjs'
import {assessApp, runApple, verifyApp, verifyDmg} from './signature.mjs'
import {AD_HOC_ENTITLEMENTS, developerIds, ENTITLEMENTS, NOTARY_PROFILE, notarizeDmg, sign as signApp, signing} from './signing.mjs'

const h = (n) => n.toString(16).toUpperCase().padStart(40, '0')
const jane = 'Jane Doe (TEAM111111)'
const listing = (...rows) => `${rows.map(([hash, name], i) => `  ${i + 1}) ${hash} "${name}"`).join('\n')}\n     ${rows.length} valid identities found\n`
const pick = (env, ...rows) => signing(env, developerIds(listing(...rows)))
const devId = (n, name = jane) => [h(n), `Developer ID Application: ${name}`]
const signHook = fileURLToPath(new URL('./signing.mjs', import.meta.url))
const builderUtil = createRequire(createRequire(import.meta.url).resolve('electron-builder/package.json')).resolve('builder-util')
const {isEnvTrue} = createRequire(import.meta.url)(builderUtil)

test('rehearsal starts without Node type stripping and reaches the missing DMG check', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'barkever-unmarked-home-'))
  t.after(() => rmSync(home, {recursive: true, force: true}))
  const flags = process.allowedNodeEnvironmentFlags.has('--no-experimental-strip-types') ? ['--no-experimental-strip-types'] : []
  const run = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import childProcess from 'node:child_process'
    import fs from 'node:fs'
    import {syncBuiltinESMExports} from 'node:module'
    import {NO_BROWSER_MARKERS} from ${JSON.stringify(new URL('../../scripts/no-browser.mjs', import.meta.url).href)}

    const {existsSync} = fs
    fs.existsSync = (file) => typeof file === 'string' && (file.endsWith('.dmg') || NO_BROWSER_MARKERS.includes(file)) ? false : existsSync(file)
    childProcess.spawnSync = (cmd, args) => {
       if (cmd === 'security') assert.deepEqual(args, ['find-identity', '-v', '-p', 'codesigning'])
       else assert.deepEqual([cmd, args], ['hdiutil', ['info']])
       return {status: 0, stdout: '', stderr: ''}
    }
    syncBuiltinESMExports()
    await import(${JSON.stringify(new URL('./rehearse.mjs', import.meta.url).href)})
  `], {env: {PATH: process.env.PATH, HOME: home}, encoding: 'utf8', timeout: 10_000})
  assert.equal(run.status, 1, run.error ?? run.stderr)
  assert.match(run.stdout, /\| failed \| FAIL \|  \| no DMG at /, run.stderr)
  assert.match(run.stdout, /\| clean up \| pass \|/)
})

test('developer ids keep each Developer ID Application certificate once, by SHA-1, with its name', () => {
  const ids = developerIds(listing([h(1), 'Screenscribe Dev'], devId(10), [h(2), `Apple Development: ${jane}`], [h(10).toLowerCase(), devId(10)[1]]))
  assert.deepEqual(ids, [{hash: h(10), name: jane}])
})

test('C1 auto: the one Developer ID signs by its SHA-1, past a dev cert and a self-made cert with the same name', () => {
  const sign = pick({}, [h(1), 'Apple Development: Jane Doe (PERS222222)'], [h(2), `${jane} local`], devId(3))
  assert.deepEqual(sign.config, {forceCodeSigning: true, mac: {identity: h(3), hardenedRuntime: true, entitlements: ENTITLEMENTS, entitlementsInherit: ENTITLEMENTS, notarize: false, sign: signHook}})
  assert.deepEqual(sign.notaryArgs, ['--keychain-profile', NOTARY_PROFILE])
  assert.deepEqual(sign.env, {CSC_FOR_PULL_REQUEST: 'false'})
  assert.equal(sign.says, `Signing with Developer ID ${jane} (${h(3)}) from the keychain; notarizing the DMG.`)
})

test('C2 a CSC_NAME shorthand that is not one exact Developer ID name refuses and lists the candidates', () => {
  assert.throws(() => pick({CSC_NAME: 'Jane Doe'}, devId(4, 'Jane Doe Consulting AS (TEAM999999)'), devId(3)), new RegExp(`matches 0 .*Jane Doe Consulting AS \\(TEAM999999\\) ${h(4)} \\| Jane Doe \\(TEAM111111\\) ${h(3)}`))
})

test('a CSC_NAME that is only a suffix of the one Developer ID name refuses', () => {
  for (const part of ['Doe (TEAM111111)', '(TEAM111111)']) assert.throws(() => pick({CSC_NAME: part}, devId(3)), /matches 0/)
})

test('C3 CSC_NAME refuses when only an Apple Development cert carries the name', () => {
  assert.throws(() => pick({CSC_NAME: 'Jane Doe'}, [h(1), 'Apple Development: Jane Doe (PERS222222)']), /matches 0 .*: none$/)
})

test('C4 CSC_NAME naming a self-made cert refuses', () => {
  assert.throws(() => pick({CSC_NAME: 'Screenscribe Dev'}, [h(5), 'Screenscribe Dev'], devId(3)), /CSC_NAME="Screenscribe Dev" matches 0/)
})

test('C5 CSC_NAME holding the SHA-1 of a non-Developer-ID cert refuses', () => {
  assert.throws(() => pick({CSC_NAME: h(1)}, [h(1), `Apple Distribution: ${jane}`], devId(3)), /matches 0/)
})

test('C6 CSC_NAME with a typo refuses instead of building unsigned', () => {
  assert.throws(() => pick({CSC_NAME: 'Jane Doe (TEAM11111X)'}, devId(3)), /matches 0/)
  assert.throws(() => pick({CSC_NAME: 'Jane Developer ID Application: Doe (TEAM111111)'}, devId(3)), /matches 0/)
  assert.throws(() => pick({CSC_NAME: ''}), /matches 0/)
})

test('C7 auto: a self-made cert listed first with the Developer ID name does not change the pick', () => {
  assert.equal(pick({}, [h(6), jane], devId(3)).config.mac.identity, h(3))
})

test('C8 a renewal: two certs with one name refuse by name and list both hashes; either SHA-1 picks it', () => {
  assert.throws(() => pick({}, devId(7), devId(3)), new RegExp(`2 Developer ID Application identities.*${h(7)} \\| .*${h(3)}`))
  assert.throws(() => pick({CSC_NAME: jane}, devId(7), devId(3)), /matches 2/)
  for (const hash of [h(7), h(10).toLowerCase()]) {
    const sign = pick({CSC_NAME: hash}, devId(7), devId(10))
    assert.equal(sign.config.mac.identity, hash.toUpperCase())
    assert.match(sign.says, /from CSC_NAME/)
  }
})

test('C9 no Developer ID under -p codesigning signs ad hoc with the hardened runtime and never notarizes, whatever notary settings are around', () => {
  for (const env of [{}, {APPLE_API_KEY: 'k', APPLE_API_KEY_ID: 'i', APPLE_API_ISSUER: 's'}, {APPLE_KEYCHAIN_PROFILE: NOTARY_PROFILE}, {APPLE_ID: 'a@b.c'}]) {
    const sign = pick(env, [h(1), 'Screenscribe Dev'])
    assert.deepEqual(sign.config, {mac: {identity: '-', hardenedRuntime: true, entitlements: AD_HOC_ENTITLEMENTS, entitlementsInherit: AD_HOC_ENTITLEMENTS, notarize: false, sign: signHook}})
    assert.equal(sign.notaryArgs, undefined)
    assert.deepEqual(sign.env, {CSC_FOR_PULL_REQUEST: 'true'})
    assert.match(sign.says, /ad hoc/)
  }
  assert.throws(() => signing({}, [], {release: true}), /Release signing requires CSC_NAME/)
})

test('CSC_NAME as an exact name, with or without a copied prefix, picks that cert by SHA-1', () => {
  for (const name of [jane, `Developer ID Application: ${jane}`]) {
    const sign = pick({CSC_NAME: name}, devId(4, 'Jane Doe Consulting AS (TEAM999999)'), devId(3))
    assert.equal(sign.config.mac.identity, h(3))
  }
})

test('CSC_LINK is refused, with or without CSC_NAME, so a certificate file never silently builds ad hoc', () => {
  for (const env of [{CSC_LINK: '/x.p12'}, {CSC_LINK: ''}, {CSC_LINK: '/x.p12', CSC_NAME: jane}]) {
    assert.throws(() => pick(env), /CSC_LINK is not supported/)
    assert.throws(() => pick(env, devId(3)), /CSC_LINK is not supported/)
  }
})

test('the signing hook passes the chosen SHA-1 to the signer and refuses a same-name renewal or name fallback', () => {
  const {config} = pick({CSC_NAME: h(3)}, devId(3), devId(7))
  const packager = {platformSpecificBuildOptions: config.mac}
  const options = {identity: h(3), app: 'Barkever.app', optionsForFile: () => ({hardenedRuntime: true})}
  const received = signApp(options, packager, (value) => value)
  assert.deepEqual(received, {...options, identityValidation: false})
  for (const identity of [h(7), jane, '-', undefined]) {
    assert.throws(() => signApp({...options, identity}, packager, assert.fail), /did not resolve the selected Developer ID SHA-1/)
  }
})

test('the signing hook keeps an ad hoc build ad hoc even if electron-builder discovers a local certificate', () => {
  const {config} = pick({}, [h(1), 'Local-Developer'])
  const options = {identity: h(1), app}
  assert.deepEqual(signApp(options, {platformSpecificBuildOptions: config.mac}, (value) => value), {...options, identity: '-', identityValidation: false})
})

const appleId = {APPLE_ID: 'dev@example.invalid', APPLE_APP_SPECIFIC_PASSWORD: 'mock-password', APPLE_TEAM_ID: 'MOCKTEAM'}
const apiKey = {APPLE_API_KEY: '/keys/mock key.p8', APPLE_API_KEY_ID: 'MOCKKEY', APPLE_API_ISSUER: 'mock-issuer'}
const profile = {APPLE_KEYCHAIN_PROFILE: 'mock-profile', APPLE_KEYCHAIN: '/keys/mock.keychain-db'}

test('each complete credential set maps to the matching notarytool arguments', () => {
  assert.deepEqual(pick(appleId, devId(3)).notaryArgs, ['--apple-id', appleId.APPLE_ID, '--password', appleId.APPLE_APP_SPECIFIC_PASSWORD, '--team-id', appleId.APPLE_TEAM_ID])
  assert.deepEqual(pick(apiKey, devId(3)).notaryArgs, ['--key', apiKey.APPLE_API_KEY, '--key-id', apiKey.APPLE_API_KEY_ID, '--issuer', apiKey.APPLE_API_ISSUER])
  assert.deepEqual(pick(profile, devId(3)).notaryArgs, ['--keychain-profile', profile.APPLE_KEYCHAIN_PROFILE, '--keychain', profile.APPLE_KEYCHAIN])
  assert.deepEqual(pick({APPLE_KEYCHAIN: profile.APPLE_KEYCHAIN}, devId(3)).notaryArgs, ['--keychain-profile', NOTARY_PROFILE, '--keychain', profile.APPLE_KEYCHAIN])
})

test('partial and blank credentials fail at signing selection', () => {
  for (const credentials of [appleId, apiKey]) {
    const entries = Object.entries(credentials)
    for (let mask = 1; mask < 7; mask++) {
      const partial = Object.fromEntries(entries.filter((_, index) => mask & (1 << index)))
      const missing = Object.keys(credentials).filter((key) => !(key in partial))
      assert.throws(() => pick(partial, devId(3)), {message: `Missing notarization credentials: ${missing.join(', ')}`})
    }
  }
  for (const credentials of [appleId, apiKey, profile]) {
    for (const key of Object.keys(credentials)) {
      for (const value of ['', ' \t']) assert.throws(() => pick({...credentials, [key]: value}, devId(3)), {message: `Missing notarization credentials: ${key}`})
    }
  }
})

test('mixed credential sets fail even if one set is complete', () => {
  for (const credentials of [{...appleId, ...apiKey}, {...appleId, ...profile}, {...apiKey, ...profile}, {...apiKey, APPLE_TEAM_ID: 'MOCKTEAM'}, {...appleId, APPLE_KEYCHAIN_PROFILE: ''}]) {
    assert.throws(() => pick(credentials, devId(3)), {message: 'Choose one notarization credential set: Apple ID, API key, or keychain profile'})
  }
})

test('status and errors omit notary credential values', () => {
  for (const credentials of [appleId, apiKey, profile]) {
    const status = pick(credentials, devId(3)).says
    for (const value of Object.values(credentials)) assert.ok(!status.includes(value))
  }
  const detail = Object.values(appleId).join(' ')
  const spawn = () => ({status: null, error: Object.assign(new Error(detail), {code: 'ENOENT'}), stdout: detail, stderr: detail})
  assert.throws(() => runApple('xcrun', ['notarytool', ...Object.values(appleId)], {sensitive: true, spawn}), {message: 'xcrun notarytool failed'})
})

const app = 'Barkever.app'
const dmg = 'Barkever-1.0.0-arm64.dmg'
const authority = `Developer ID Application: ${jane}`
const developer = `CodeDirectory v=20500 flags=0x10000(runtime) hashes=9+7\nAuthority=${authority}\nAuthority=Developer ID Certification Authority\n`
const adHoc = 'CodeDirectory v=20500 flags=0x10002(adhoc,runtime) hashes=9+7\nSignature=adhoc\n'
const notarized = 'source=Notarized Developer ID'
const strictVerify = ['codesign', '--verify', '--deep', '--strict', app]
const display = ['codesign', '-dv', '--verbose=2', app]
const requirement = '=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
const developerIdVerify = (path, hash) => ['codesign', '--verify', '--strict', '-R', `${requirement} and certificate leaf = H"${hash}"`, path]
const appAssessment = ['spctl', '--assess', '--type', 'execute', '--verbose', app]
const dmgAssessment = ['spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose', dmg]
const validateStaple = ['xcrun', 'stapler', 'validate', dmg]

function mockApple(commands, responses = {}) {
  const calls = []
  const spawn = (cmd, args) => {
    const index = calls.length
    calls.push([cmd, ...args])
    assert.deepEqual(calls[index], commands[index])
    return {status: 0, stdout: '', stderr: '', ...responses[index]}
  }
  return {calls, run: (cmd, args, options) => runApple(cmd, args, {...options, spawn})}
}

test('strict app verification and signature display both stop on a command failure', () => {
  for (const [index, failure] of [[0, {status: 1, stderr: 'invalid nested signature'}], [1, {status: null, signal: 'SIGTERM', stderr: developer}]]) {
    const commands = [strictVerify, display].slice(0, index + 1)
    const {calls, run} = mockApple(commands, {[index]: failure})
    assert.throws(() => verifyApp(app, h(3), run), /codesign (?:--verify|-dv) failed/)
    assert.deepEqual(calls, commands)
  }
})

test('the app needs the hardened runtime and the expected signing mode', () => {
  const commands = [strictVerify, display]
  const local = mockApple(commands, {1: {stderr: adHoc}})
  assert.equal(verifyApp(app, '-', local.run), 'signed ad hoc')
  assert.deepEqual(local.calls, commands)
  for (const [output, identity, error] of [
    [developer.replace('0x10000', '0x0'), h(3), /without the hardened runtime/],
    [developer.replace('CodeDirectory', 'Other'), h(3), /without the hardened runtime/],
    [developer.replace('Developer ID Application:', 'Apple Development:'), undefined, /expected a Developer ID Application signature/],
    [developer.split('\n')[0], undefined, /expected a Developer ID Application signature/],
    [adHoc, undefined, /expected a Developer ID Application signature/],
    [adHoc.replace('Signature=adhoc', 'Authority=signed ad hoc'), '-', /expected an ad hoc app/],
    [developer, '-', /expected an ad hoc app/],
  ]) {
    const {calls, run} = mockApple(commands, {1: {stderr: output}})
    assert.throws(() => verifyApp(app, identity, run), error)
    assert.deepEqual(calls, commands)
  }
})

test('release app verification cryptographically pins the selected leaf even when the displayed name matches', () => {
  const commands = [strictVerify, display, developerIdVerify(app, h(3))]
  const pass = mockApple(commands, {1: {stderr: developer}})
  assert.equal(verifyApp(app, h(3), pass.run), authority)
  assert.deepEqual(pass.calls, commands)
  const fail = mockApple(commands, {1: {stderr: developer}, 2: {status: 1, stderr: 'failed to satisfy code requirement'}})
  assert.throws(() => verifyApp(app, h(3), fail.run), /failed to satisfy code requirement/)
  assert.deepEqual(fail.calls, commands)
  const unpinned = mockApple([strictVerify, display], {1: {stderr: developer}})
  assert.throws(() => verifyApp(app, undefined, unpinned.run), /Expected a Developer ID Application SHA-1 fingerprint/)
})

test('Gatekeeper needs a successful assessment and one exact notarized source line', () => {
  const commands = [appAssessment]
  assert.equal(assessApp(app, mockApple(commands, {0: {stderr: `${app}: accepted\n${notarized}\r\n`}}).run), notarized)
  assert.throws(() => assessApp(app, mockApple(commands, {0: {status: 1, stderr: notarized}}).run), /spctl --assess failed/)
  for (const output of ['', 'source=Developer ID', `prefix ${notarized}`, `${notarized} (custom)`, `${notarized}\nsource=Developer ID`]) {
    assert.throws(() => assessApp(app, mockApple(commands, {0: {stderr: output}}).run), /did not report a notarized Developer ID/)
  }
})

test('release rehearsal verifies the DMG signature and requires a valid staple before Gatekeeper', () => {
  const commands = [developerIdVerify(dmg, h(3)), validateStaple, dmgAssessment]
  const pass = mockApple(commands, {2: {stdout: notarized}})
  assert.equal(verifyDmg(dmg, h(3), pass.run), notarized)
  assert.deepEqual(pass.calls, commands)
  const fail = mockApple(commands.slice(0, 2), {1: {status: 65, stderr: 'no stapled ticket'}})
  assert.throws(() => verifyDmg(dmg, h(3), fail.run), /no stapled ticket/)
  assert.deepEqual(fail.calls, commands.slice(0, 2))
  assert.throws(() => verifyDmg(dmg, undefined, assert.fail), /Expected a Developer ID Application SHA-1 fingerprint/)
})

test('release signs the actual DMG, submits it, staples it and verifies it by the same SHA-1', () => {
  const args = pick({}, devId(3)).notaryArgs
  const commands = [
    ['codesign', '--sign', h(3), '--timestamp', dmg],
    ['xcrun', 'notarytool', 'submit', dmg, '--wait', '--output-format', 'json', ...args],
    ['xcrun', 'stapler', 'staple', dmg],
    developerIdVerify(dmg, h(3)),
    validateStaple,
    dmgAssessment,
  ]
  const responses = {1: {stdout: '{"status":"Accepted"}'}, 5: {stderr: notarized}}
  const pass = mockApple(commands, responses)
  notarizeDmg(dmg, h(3), args, pass.run)
  assert.deepEqual(pass.calls, commands)
  for (const [index, command] of commands.entries()) {
    const expected = commands.slice(0, index + 1)
    const fail = mockApple(expected, {...responses, [index]: {...responses[index], status: 1}})
    assert.throws(() => notarizeDmg(dmg, h(3), args, fail.run), {message: `${command[0]} ${command[1]} failed` + (index === 5 ? `: ${notarized}` : '')})
    assert.deepEqual(fail.calls, expected)
  }
  for (const stdout of ['{"status":"Invalid"}', '{"status":"In Progress"}', '{}', 'null', 'not json']) {
    const expected = commands.slice(0, 2)
    const {calls, run} = mockApple(expected, {1: {stdout}})
    assert.throws(() => notarizeDmg(dmg, h(3), args, run), /notarytool (did not accept|returned an invalid response)/)
    assert.deepEqual(calls, expected)
  }
})

test('a rejected submission names its id and prints the notary log, whatever notarytool exits with', (t) => {
  const args = pick({}, devId(3)).notaryArgs
  const id = '2efe2717-52ef-43a5-96dc-0797e4ca1041'
  const submit = ['xcrun', 'notarytool', 'submit', dmg, '--wait', '--output-format', 'json', ...args]
  const log = ['xcrun', 'notarytool', 'log', id, ...args]
  const printed = []
  t.mock.method(console, 'error', (line) => printed.push(line))
  for (const [exit, logReply] of [[0, {stdout: '{"issues":[{"message":"The binary is not signed."}]}'}], [1, {status: 1}]]) {
    printed.length = 0
    const {calls, run} = mockApple([['codesign', '--sign', h(3), '--timestamp', dmg], submit, log], {1: {status: exit, stdout: JSON.stringify({id, status: 'Invalid'})}, 2: logReply})
    assert.throws(() => notarizeDmg(dmg, h(3), args, run), {message: `notarytool did not accept the DMG: submission ${id} is Invalid`})
    assert.equal(calls.length, 3)
    assert.match(printed.join('\n'), exit ? new RegExp(`could not fetch the log for submission ${id}`) : /The binary is not signed/)
  }
})

function packagingCli(t, identity = '-', buildArgs = [], buildEnv = {}) {
  const root = mkdtempSync(join(tmpdir(), 'barkever-package-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const mac = join(root, 'mac')
  const image = join(mac, 'dist', `Barkever-1.0.0-${process.arch}.dmg`)
  const appleChecks = join(root, 'apple-checks')
  const put = (file, contents) => {
    mkdirSync(dirname(file), {recursive: true})
    writeFileSync(file, contents)
  }
  cpSync(fileURLToPath(new URL('.', import.meta.url)), join(mac, 'scripts'), {recursive: true})
  cpSync(fileURLToPath(new URL('../test', import.meta.url)), join(mac, 'test'), {recursive: true})
  put(join(mac, 'package.json'), JSON.stringify({version: '1.0.0', dependencies: {fixture: '1.0.0'}}))
  put(join(mac, 'src/main.ts'), '')
  put(join(mac, 'src/ai/messages.mjs'), `export const NONE = ${JSON.stringify(NONE)}`)
  for (const file of ['test-cli.mjs', 'model-test-env.cjs', 'model-test-network.cjs'])
    cpSync(new URL(`../src/ai/${file}`, import.meta.url), join(mac, 'src/ai', file))
  put(join(root, 'scripts/no-browser.mjs'), readFileSync(new URL('../../scripts/no-browser.mjs', import.meta.url)))
  put(join(root, 'app/dist/client/index.html'), '')
  put(join(root, 'app/dist/server/server.js'), '')
  put(join(mac, 'node_modules/electron/package.json'), '{"version":"1.0.0"}')
  put(join(mac, 'node_modules/fixture/package.json'), '{"version":"1.0.0"}')
  put(join(mac, 'node_modules/@playwright/test/index.js'), `
    const assert = require('node:assert/strict')
    const {appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync} = require('node:fs')
    const {join} = require('node:path')
    exports._electron = {launch: async ({env}) => {
      const {HOME: home, BARKEVER_USER_DATA: data, BARKEVER_TEST_AI_BIN: bin} = env
      assert.equal(env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin')
      assert.deepEqual(readdirSync(home), [])
      mkdirSync(data, {recursive: true})
      writeFileSync(join(data, 'port'), '24100')
      const record = (call) => appendFileSync(join(bin, 'calls.jsonl'), JSON.stringify(call) + '\\n')
      const page = {
        getByRole: () => ({waitFor: async () => {}}),
        evaluate: async (fn, request) => {
          if (!request) return String(fn).includes('serviceWorker') ? 'http://localhost/sw.js' : []
          const codexLogin = '.codex/auth.json'
          if (!existsSync(join(home, codexLogin))) return {error: ${JSON.stringify(NONE)}}
          const claudeLogin = '.claude/.credentials.json'
          let provider = 'claude'
          record({cli: provider, home})
          if (!existsSync(join(home, claudeLogin))) {
            provider = 'codex'
            record({cli: provider, home: join(env.TMPDIR, 'codex-home'), links: [codexLogin]})
          }
          const [note] = request.notes
          return {provider, citations: [{id: note.id, quote: note.text}]}
        },
        screenshot: async () => {},
        title: async () => 'Barkever',
        url: () => 'http://localhost/'
      }
      return {
        process: () => ({pid: 1, exitCode: 0}),
        firstWindow: async () => page,
        evaluate: async () => true,
        close: async () => {}
      }
    }}
  `)
  const preload = join(root, 'mock-apple.mjs')
  put(preload, `
    import assert from 'node:assert/strict'
    import child from 'node:child_process'
    import fs, {appendFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
    import {createRequire, syncBuiltinESMExports} from 'node:module'
    import {join} from 'node:path'
    import {NO_BROWSER_MARKERS} from './scripts/no-browser.mjs'
    Object.defineProperty(process, 'platform', {value: 'darwin'})
    const {existsSync} = fs
    fs.existsSync = (file) => NO_BROWSER_MARKERS.includes(file) ? false : existsSync(file)
    const identity = ${JSON.stringify(identity)}
    const keychain = process.env.MOCK_KEYCHAIN ?? ${JSON.stringify(identity === '-' ? '' : listing([identity, authority]))}
    const result = (stdout = '', stderr = '', status = 0) => ({stdout, stderr, status})
    const {isEnvTrue} = createRequire(import.meta.url)(${JSON.stringify(builderUtil)})
    child.execFileSync = (cmd, args, options) => {
      if (cmd.endsWith('/electron-builder')) {
        const env = options?.env ?? process.env
        if (env.GITHUB_BASE_REF && !isEnvTrue(env.CSC_FOR_PULL_REQUEST)) process.env.MOCK_UNSIGNED_APP = '1'
        const {directories: {output}, extraResources, mac} = JSON.parse(readFileSync(args.at(-1), 'utf8'))
        assert.equal(mac.extendInfo?.ElectronSquirrelPreventDowngrades, true)
        assert.deepEqual(extraResources, [{from: 'runtime/node_modules', to: 'node_modules'}])
        const stage = args[args.indexOf('--projectDir') + 1]
        assert.equal(JSON.parse(readFileSync(join(stage, 'runtime/node_modules/fixture/package.json'), 'utf8')).version, '1.0.0')
        mkdirSync(join(output, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Barkever.app'), {recursive: true})
        writeFileSync(join(output, 'Barkever-1.0.0-' + process.arch + '.dmg'), 'unsigned DMG')
      } else if (cmd === '/usr/bin/ditto') writeFileSync(args.at(-1), 'updater ZIP')
      else assert.ok(['pnpm', 'xcrun'].includes(cmd), cmd)
    }
    child.spawnSync = (cmd, args) => {
      const [command] = args
      const path = args.at(-1)
      if (cmd === 'xcrun' || cmd === 'spctl') appendFileSync(${JSON.stringify(appleChecks)}, [cmd, ...args.slice(0, 2)].join(' ') + '\\n')
      if (cmd === 'security') {
        assert.deepEqual(args, ['find-identity', '-v', '-p', 'codesigning'])
        return result(keychain)
      } else if (cmd === 'codesign') {
        if (command === '--sign') {
          assert.equal(args[1], identity)
          writeFileSync(path, 'signed DMG')
        } else if (command === '-d') {
          return readFileSync(path, 'utf8').startsWith('unsigned DMG')
            ? result('', path + ': code object is not signed at all\\n', 1)
            : result('', 'Executable=' + path)
        } else if (command === '-dv') return result('', identity === '-' ? ${JSON.stringify(adHoc)} : ${JSON.stringify(developer)})
        else if (args.includes('--deep') && process.env.MOCK_UNSIGNED_APP) return result('', 'app is not signed at all', 1)
        else if (args.includes('-R')) {
          const isDmg = path.endsWith('.dmg')
          if (isDmg && readFileSync(path, 'utf8') !== 'signed DMG') return result('', 'code object is not signed at all', 1)
          if (args[3] !== ${JSON.stringify(requirement)} + ' and certificate leaf = H"' + identity + '"') {
            return result('', (isDmg ? 'DMG' : 'app') + ' failed to satisfy code requirement', 1)
          }
          if (!isDmg && process.env.MOCK_APP_MISMATCH) return result('', 'app failed to satisfy code requirement', 1)
        }
      } else if (cmd === 'xcrun' && command === 'notarytool') return result('{"status":"Accepted"}')
      else if (cmd === 'xcrun' && command === 'stapler') assert.ok(path.endsWith('.dmg'), 'the DMG carries the rehearsal ticket')
      else if (cmd === 'spctl') return result('', ${JSON.stringify(notarized)})
      else assert.ok(['xcrun', 'hdiutil', 'ditto'].includes(cmd), cmd)
      return result()
    }
    syncBuiltinESMExports()
  `)
  const run = (script, args, env = {}) => spawnSync(process.execPath, ['--import', preload, join(mac, 'scripts', script), ...args], {encoding: 'utf8', env})
  const build = (args = [], env) => run('build.mjs', args, env)
  const built = build(buildArgs, buildEnv)
  assert.equal(built.status, 0, built.stdout + built.stderr)
  return {image, digest: join(mac, 'node_modules/.barkever-ad-hoc-dmg-sha256'), appleChecks, build, rehearse: (args = [], env) => run('rehearse.mjs', args, {HOME: join(root, 'unmarked-home'), ...env})}
}

test('a pull request run still signs the ad hoc build, but never lets electron-builder sign a Developer ID one', (t) => {
  const {rehearse} = packagingCli(t, '-', [], {GITHUB_BASE_REF: 'staging'})
  const adHoc = rehearse()
  assert.equal(adHoc.status, 0, adHoc.stdout + adHoc.stderr)
  const {build} = packagingCli(t, h(3), ['--release'], {CSC_NAME: h(3)})
  const release = build(['--release'], {CSC_NAME: h(3), GITHUB_BASE_REF: 'staging'})
  assert.equal(release.status, 1, release.stdout + release.stderr)
  assert.match(release.stderr, /app is not signed at all/)
})

test('electron-builder reads the Developer ID env as no pull request signing, and the ad hoc env as yes', () => {
  assert.equal(isEnvTrue(pick({}, devId(3)).env.CSC_FOR_PULL_REQUEST), false)
  assert.equal(isEnvTrue(pick({}).env.CSC_FOR_PULL_REQUEST), true)
  assert.equal(isEnvTrue(''), true)
})

test('a pull request run refuses to sign a Developer ID build even when the caller set CSC_FOR_PULL_REQUEST=true', (t) => {
  const {build} = packagingCli(t, h(3), ['--release'], {CSC_NAME: h(3)})
  const release = build(['--release'], {CSC_NAME: h(3), GITHUB_BASE_REF: 'staging', CSC_FOR_PULL_REQUEST: 'true'})
  assert.equal(release.status, 1, release.stdout + release.stderr)
  assert.match(release.stderr, /app is not signed at all/)
})

test('bare build and rehearsal use the only Developer ID in Keychain and ignore an adjacent record', (t) => {
  const {image, rehearse} = packagingCli(t, h(3))
  function passes() {
    const {status, stdout, stderr} = rehearse()
    assert.equal(status, 0, stdout + stderr)
    assert.match(stdout, /stapler validate and spctl --assess \| pass /)
    assert.ok(stdout.includes(authority))
    assert.match(stdout, /spctl --assess --type execute \| pass /)
    assert.match(stdout, /\| quit \| pass /)
  }
  passes()
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: '-'}))
  passes()

  const mismatch = rehearse([], {MOCK_APP_MISMATCH: '1'})
  assert.equal(mismatch.status, 1, mismatch.stdout + mismatch.stderr)
  assert.match(mismatch.stdout, /app failed to satisfy code requirement/)
  assert.doesNotMatch(mismatch.stdout, /\| launch\b/)
})

test('bare owner rehearsal rejects a tampered or ad hoc DMG even with a forged sidecar', (t) => {
  const {image, rehearse} = packagingCli(t, h(3))
  for (const contents of ['signed DMG tampered', 'unsigned DMG']) {
    writeFileSync(image, contents)
    writeFileSync(`${image}.signing.json`, JSON.stringify({identity: '-', sha256: createHash('sha256').update(contents).digest('hex')}))
    const {status, stdout, stderr} = rehearse()
    assert.equal(status, 1, stdout + stderr)
    assert.match(stdout, /codesign --verify failed/)
    assert.doesNotMatch(stdout, /\| mount DMG /)
  }
})

test('bare rehearsal refuses ambiguous Developer IDs even with an adjacent signing record', (t) => {
  const {image, rehearse} = packagingCli(t, h(3))
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: h(3)}))
  const {status, stdout, stderr} = rehearse([], {MOCK_KEYCHAIN: listing(devId(3), devId(7))})
  assert.equal(status, 1, stdout + stderr)
  assert.match(stdout, /2 Developer ID Application identities in the keychain/)
  assert.doesNotMatch(stdout, /\| mount DMG /)
})

test('bare build and rehearsal with no Developer ID use the local checksum and ignore an adjacent record', (t) => {
  const {image, digest, rehearse} = packagingCli(t)
  const record = `${image}.signing.json`
  assert.equal(readFileSync(digest, 'utf8'), `${createHash('sha256').update(readFileSync(image)).digest('hex')}\n`)
  function passes(args) {
    const {status, stdout, stderr} = rehearse(args)
    assert.equal(status, 0, stdout + stderr)
    assert.match(stdout, /signed ad hoc/)
    assert.match(stdout, /\| quit \| pass /)
    assert.doesNotMatch(stdout, /spctl/)
  }
  passes([])
  writeFileSync(record, JSON.stringify({identity: h(7)}))
  passes([])
  passes(['--ad-hoc'])
})

test('a forged sidecar checksum cannot make local rehearsal accept a replacement DMG', (t) => {
  const {image, rehearse} = packagingCli(t)
  for (const contents of ['unsigned DMG replacement', 'signed DMG', 'corrupted DMG']) {
    writeFileSync(image, contents)
    writeFileSync(`${image}.signing.json`, JSON.stringify({identity: '-', sha256: createHash('sha256').update(contents).digest('hex')}))
    const {status, stdout, stderr} = rehearse()
    assert.equal(status, 1, stdout + stderr)
    assert.match(stdout, /ad hoc DMG does not match the local build/)
    assert.doesNotMatch(stdout, /\| mount DMG /)
  }
})

test('bare rehearsal rejects an unsigned app even when the local DMG checksum matches', (t) => {
  const {rehearse} = packagingCli(t)
  const {status, stdout, stderr} = rehearse([], {MOCK_UNSIGNED_APP: '1'})
  assert.equal(status, 1, stdout + stderr)
  assert.match(stdout, /app is not signed at all/)
  assert.doesNotMatch(stdout, /\| launch\b/)
})

test('a forged ad hoc sidecar cannot downgrade explicit release rehearsal', (t) => {
  const {image, rehearse} = packagingCli(t)
  const sha256 = createHash('sha256').update('unsigned DMG').digest('hex')
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: '-', sha256}))
  const {status, stdout, stderr} = rehearse(['--release'], {CSC_NAME: h(3), MOCK_KEYCHAIN: listing(devId(3))})
  assert.equal(status, 1, stdout + stderr)
  assert.match(stdout, /code object is not signed at all/)
  assert.doesNotMatch(stdout, /\| mount DMG /)
})

test('release build and rehearsal use CSC_NAME and verify notarization', (t) => {
  const {image, appleChecks, rehearse} = packagingCli(t, h(3), ['--release'], {CSC_NAME: h(3)})
  assert.deepEqual(readFileSync(appleChecks, 'utf8').trim().split('\n'), [
    'xcrun notarytool submit',
    'xcrun stapler staple',
    'xcrun stapler validate',
    'spctl --assess --type',
  ])
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: h(7)}))
  for (const args of [[], ['--release']]) {
    const valid = rehearse(args, {CSC_NAME: `Developer ID Application: ${jane}`, MOCK_KEYCHAIN: listing(devId(7, 'Other Developer (TEAM222222)'), devId(3))})
    assert.equal(valid.status, 0, valid.stdout + valid.stderr)
    assert.match(valid.stdout, /stapler validate and spctl --assess \| pass /)
    assert.match(valid.stdout, /spctl --assess --type execute \| pass /)
    assert.match(valid.stdout, /\| Ask with each synthetic CLI login \| pass /)
  }
  const conflict = rehearse(['--ad-hoc'], {CSC_NAME: h(3)})
  assert.equal(conflict.status, 1, conflict.stdout + conflict.stderr)
  assert.match(conflict.stdout, /--ad-hoc conflicts with CSC_NAME/)
  const mismatch = rehearse(['--release'], {CSC_NAME: h(3), MOCK_APP_MISMATCH: '1'})
  assert.equal(mismatch.status, 1, mismatch.stdout + mismatch.stderr)
  assert.match(mismatch.stdout, /app failed to satisfy code requirement/)
  assert.doesNotMatch(mismatch.stdout, /\| launch\b/)
})

test('bare owner and release rehearsal reject a notarized DMG from a different Developer ID with a matching sidecar', (t) => {
  const {image, rehearse} = packagingCli(t, h(7))
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: h(7)}))
  for (const [args, env] of [
    [[], {MOCK_KEYCHAIN: listing(devId(3))}],
    [['--release'], {CSC_NAME: h(3), MOCK_KEYCHAIN: listing(devId(3), devId(7))}],
  ]) {
    const {status, stdout, stderr} = rehearse(args, env)
    assert.equal(status, 1, stdout + stderr)
    assert.match(stdout, /DMG failed to satisfy code requirement/)
    assert.doesNotMatch(stdout, /\| mount DMG /)
  }
})

test('release build and rehearsal require CSC_NAME even with one Developer ID in Keychain', (t) => {
  const {image, build, rehearse} = packagingCli(t, h(3))
  writeFileSync(`${image}.signing.json`, JSON.stringify({identity: h(3)}))
  const rejected = build(['--release'])
  assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr)
  assert.match(rejected.stderr, /Release signing requires CSC_NAME/)
  assert.doesNotMatch(rejected.stdout, /Built /)
  const {status, stdout, stderr} = rehearse(['--release'])
  assert.equal(status, 1, stdout + stderr)
  assert.match(stdout, /Release rehearsal requires CSC_NAME/)
  assert.doesNotMatch(stdout, /\| mount DMG /)
})

test('bundle imports keep bare package names and drop relative, absolute, node: and non-package strings', () => {
  const code = `import {a} from "react";import "idb";import x from "@tanstack/react-router/ssr/server";const y = await import("./assets/a.js");import z from "/abs.js";import {c} from "node:crypto";const s = "from\\")) : ";export {q} from '@scope/pkg'`
  assert.deepEqual(bareImports(code), ['react', 'idb', '@tanstack/react-router', '@scope/pkg'])
})

test('bundle packages read every .js file under the folder, nested ones too, and nothing else', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'barkever-bundle-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'server.js'), 'import "react"; import a from "./assets/a.js"')
  writeFileSync(join(dir, 'assets/a.js'), 'import {b} from "idb"; import {c} from "react"')
  writeFileSync(join(dir, 'assets/a.js.map'), '{"sourcesContent": ["import x from \\"vite\\""]}')
  writeFileSync(join(dir, 'README.md'), 'import y from "nope"')
  assert.deepEqual(bundlePackages(dir), ['idb', 'react'])
})

function tree(t) {
  const root = mkdtempSync(join(tmpdir(), 'barkever-installed-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const pkg = (dir, json) => (mkdirSync(dir, {recursive: true}), writeFileSync(join(dir, 'package.json'), JSON.stringify(json)), dir)
  const store = join(root, 'store')
  pkg(join(store, 'a@1/node_modules/a'), {version: '1.0.0', dependencies: {b: '^2'}, peerDependencies: {c: '3'}})
  pkg(join(store, 'a@1/node_modules/b'), {version: '2.0.0'})
  pkg(join(store, 'c@3/node_modules/c'), {version: '3.0.0'})
  symlinkSync(join(store, 'c@3/node_modules/c'), join(store, 'a@1/node_modules/c'))
  const app = join(root, 'app')
  mkdirSync(join(app, 'node_modules'), {recursive: true})
  symlinkSync(join(store, 'a@1/node_modules/a'), join(app, 'node_modules/a'))
  return {root, app, pkg}
}

test('the installed closure follows symlinks to each dependency and peer as installed', (t) => {
  const {root, app} = tree(t)
  const picked = installedClosure([['a', app]])
  assert.deepEqual([...picked.keys()], ['node_modules/a', 'node_modules/a/node_modules/b', 'node_modules/a/node_modules/c'])
  assert.match(picked.get('node_modules/a/node_modules/b'), /store\/a@1\/node_modules\/b$/)
  assert.match(picked.get('node_modules/a/node_modules/c'), /store\/c@3\/node_modules\/c$/)
  const shared = installedClosure([['a', app], ['c', join(root, 'store/c@3')]])
  assert.equal(shared.get('node_modules/c'), picked.get('node_modules/a/node_modules/c'))
  assert.equal(shared.has('node_modules/a/node_modules/c'), false)
})

test('the packaged dependency tree retains both installed versions when callers need different versions', (t) => {
  const {root, app, pkg} = tree(t)
  const other = join(root, 'other')
  pkg(join(other, 'node_modules/b'), {version: '9.0.0'})
  const staged = join(root, 'staged')
  for (const [path, dir] of installedClosure([['a', app], ['b', other]])) cpSync(dir, join(staged, path), {recursive: true})
  assert.equal(createRequire(join(staged, 'index.js'))('b/package.json').version, '9.0.0')
  assert.equal(createRequire(join(staged, 'node_modules/a/index.js'))('b/package.json').version, '2.0.0')
  assert.throws(() => installedClosure([['b', join(root, 'store/a@1')], ['b', other]]), /conflicting installs for b/)
})

test('the installed closure skips an absent optional peer and refuses an absent required dependency', (t) => {
  const {root, app, pkg} = tree(t)
  assert.throws(() => installedClosure([['nope', app]]), /nope is not installed/)
  const b = join(root, 'store/a@1/node_modules/b')
  const optional = {version: '2.0.0', peerDependencies: {gone: '1'}, peerDependenciesMeta: {gone: {optional: true}}}
  pkg(b, optional)
  assert.equal(installedClosure([['a', app]]).size, 3)
  pkg(join(root, 'store/a@1/node_modules/gone'), {version: '1.0.0'})
  assert.equal(installedClosure([['a', app]]).size, 4)
  pkg(b, {...optional, peerDependencies: {missing: '1'}})
  assert.throws(() => installedClosure([['a', app]]), /missing is not installed/)
})
