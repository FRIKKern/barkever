import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {generateKeyPairSync, hash, sign, verify} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {squirrelInstaller} from './update-install.ts'
import {createUpdater} from './updater.ts'

const builder = createRequire(import.meta.resolve('electron-builder'))
const tools = createRequire(builder.resolve('app-builder-lib'))
const semver = tools('semver')
const plist = tools('plist')
const {Open} = tools('unzipper')
const yaml = createRequire(import.meta.url)('js-yaml')

const feed = `https://github.com/FRIKKern/barkever/releases/latest/download/update-${process.arch}.json`
const options = {platform: 'darwin', packaged: true, signed: true, testMode: false, feed}
const digest = (bytes: Buffer) => hash('sha256', bytes)
const team = 'TESTTEAM01'
const bundle = 'no.guerrilla.barkever'
const trusted = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')
const contents = 'Barkever.app/Contents'
const info = `${contents}/Info.plist`
const seal = `${contents}/fixture.sig`

type Offer = {
  current: string
  target: string
  signature: 'valid' | 'invalid' | 'missing'
  wrongKey: boolean
  wrongTeam: boolean
  wrongBundle: boolean
  wrongPlist?: boolean
  wrongHash?: boolean
  missingTransfer?: boolean
}

function directory(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'barkever-contract-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  return root
}

function archives(t: TestContext) {
  const cwd = directory(t)
  mkdirSync(join(cwd, contents), {recursive: true})
  const cache = new Map<string, Buffer>()
  return ({target, signature, wrongKey, wrongTeam, wrongBundle}: Offer, build = 'A') => {
    const body = Buffer.from(plist.build({
      CFBundleShortVersionString: target,
      CFBundleIdentifier: wrongBundle ? 'no.guerrilla.another' : bundle,
      FixtureTeam: wrongTeam ? 'TESTTEAM02' : team,
      FixtureBuild: build,
    }))
    const key = JSON.stringify([body.toString(), signature, wrongKey])
    const hit = cache.get(key)
    if (hit) return hit
    writeFileSync(join(cwd, info), body)
    const bytes = sign(null, body, (wrongKey ? other : trusted).privateKey)
    if (signature === 'invalid') bytes[0] ^= 1
    writeFileSync(join(cwd, seal), bytes)
    const files = signature === 'missing' ? [info] : [info, seal]
    const zip = execFileSync('/usr/bin/zip', ['-X0q', '-', ...files], {cwd})
    cache.set(key, zip)
    return zip
  }
}

async function designatedRequirement(zip: Buffer) {
  const archive = await Open.buffer(zip)
  const file = (name: string) => archive.files.find((entry: {path: string}) => entry.path === name)?.buffer()
  const body = await file(info)
  const signature = await file(seal)
  if (!signature || !verify(null, body, trusted.publicKey, signature)) return false
  const identity = plist.parse(body.toString())
  return identity.FixtureTeam === team && identity.CFBundleIdentifier === bundle
}

function squirrelVersions(current: string, target: string) {
  return [current, target].every((version) => /^\d+\.\d+\.\d+$/.test(version))
}

type Fault = 'skip signature' | 'swap at install' | 'accept all' | 'reject all'
type Selection = (current: string, target: string) => boolean

function fixture(t: TestContext) {
  const temp = directory(t)
  const zip = archives(t)
  const localFetch = globalThis.fetch
  const remote = t.mock.method(globalThis, 'fetch')
  return async (offer: Offer, fault?: Fault | Selection) => {
    const {current, target} = offer
    const running = {CFBundleShortVersionString: current, ElectronSquirrelPreventDowngrades: true}
    const payload = offer.wrongPlist ? {...offer, target: current} : offer
    const original = zip(payload)
    const sha256 = digest(offer.wrongHash ? zip(payload, 'B') : original)
    const url = `./Barkever-${target}-${process.arch}.zip`
    const requests: string[] = []
    remote.mock.mockImplementation(async (request) => {
      requests.push(String(request))
      if (String(request) === feed) return Response.json({version: target, url, sha256})
      return new Response(new Uint8Array(original))
    })

    let endpoint = ''
    let loopbackJSON = ''
    let failure: unknown
    let staged: Buffer | undefined
    let installed: Buffer | undefined
    let restarts = 0
    const native = Object.assign(new EventEmitter(), {
      setFeedURL: ({url}: {url: string}) => { endpoint = url },
      checkForUpdates() {
        void (async () => {
          assert.equal(new URL(endpoint).hostname, '127.0.0.1')
          const manifest = await localFetch(endpoint)
          loopbackJSON = await manifest.text()
          const {url} = JSON.parse(loopbackJSON)
          assert.equal(url, `${endpoint}/Barkever.zip`)
          if (offer.missingTransfer) {
            native.emit('update-downloaded')
            return
          }
          const bytes = Buffer.from(await (await localFetch(url)).arrayBuffer())
          if (running.ElectronSquirrelPreventDowngrades && !squirrelVersions(running.CFBundleShortVersionString, payload.target)) {
            native.emit('error')
            return
          }
          const signed = fault === 'skip signature' || await designatedRequirement(bytes)
          if (fault === 'reject all' || (fault !== 'accept all' && !signed)) {
            native.emit('error')
            return
          }
          staged = bytes
          native.emit('update-downloaded')
        })().catch((error) => {
          failure = error
          native.emit('error')
        })
      },
      quitAndInstall() {
        restarts++
        installed = fault === 'swap at install' ? zip(payload, 'B') : staged
      },
    })
    let version = current
    if (typeof fault === 'function') version = fault(current, target) ? '0.0.0' : target
    if (fault === 'accept all') version = '0.0.0'
    const updater = createUpdater({...options, temp, version, installer: squirrelInstaller(native)})
    const state = await updater.check()
    if (failure) throw failure
    if (loopbackJSON) {
      const entry = JSON.parse(loopbackJSON)
      assert.deepEqual(entry, yaml.load(loopbackJSON, {schema: yaml.JSON_SCHEMA}))
      assert.equal(entry.name, target)
    }
    assert.equal(restarts, 0)
    updater.install()
    updater.install()
    assert.deepEqual(readdirSync(temp), [])
    const newer = semver.gt(target, current)
    const supported = squirrelVersions(current, target)
    const handedOff = newer && supported && !offer.wrongHash && !offer.wrongPlist
    const accepted = handedOff && !offer.missingTransfer && offer.signature === 'valid' && !offer.wrongKey && !offer.wrongTeam && !offer.wrongBundle
    const expectedState = !newer ? {status: 'current'} : accepted ? {status: 'ready', version: target}
      : !supported ? {status: 'error', reason: 'version-format'}
      : {status: 'error', reason: offer.wrongHash ? 'integrity' : offer.missingTransfer ? 'transfer' : 'installer'}
    const actual = {
      state, requests, native: Boolean(endpoint), restarts,
      staged: staged && digest(staged), installed: installed && digest(installed),
    }
    const expected = {
      state: expectedState,
      requests: newer && supported ? [feed, new URL(url, feed).href] : [feed],
      native: handedOff,
      restarts: Number(accepted),
      staged: accepted ? sha256 : undefined,
      installed: accepted ? sha256 : undefined,
    }
    const verify = () => assert.deepEqual(actual, expected, JSON.stringify(offer))
    return {actual, expected, verify}
  }
}

const good: Offer = {
  current: '1.9.0', target: '1.10.0', signature: 'valid',
  wrongKey: false, wrongTeam: false, wrongBundle: false,
}

test('latest JSON → newer SemVer → Squirrel version format → ZIP hash and plist → modeled signing identity → restart', async (t) => {
  t.diagnostic('ElectronSquirrelPreventDowngrades requires N.N.N for both the running and the downloaded bundle.')
  t.diagnostic('For a packaged Developer ID build, Squirrel.Mac must accept the same team and bundle ID before restart.')
  t.diagnostic('Ed25519 models the Squirrel.Mac signature boundary only. No Sparkle appcast or embedded EdDSA key.')
  t.diagnostic('Barkever verifies the ZIP during handoff. Squirrel checks downgrades at download only. A ShipIt cache swap after update-downloaded is outside this guarantee.')
  t.diagnostic('No real codesign, notarization, Gatekeeper, external network, release, ShipIt installation or relaunch.')
  const run = fixture(t)
  const versions = ['1.9.0', '1.10.0-rc.1', '1.10.0']
  const flags = [false, true]
  let cases = 0
  let handedOff = 0
  let installed = 0
  for (const current of versions)
    for (const target of versions)
      for (const signature of ['valid', 'invalid', 'missing'] as const)
        for (const wrongKey of flags)
          for (const wrongTeam of flags)
            for (const wrongBundle of flags) {
              cases++
              const result = await run({current, target, signature, wrongKey, wrongTeam, wrongBundle})
              result.verify()
              if (result.actual.native) handedOff++
              installed += result.actual.restarts
            }
  assert.deepEqual({cases, handedOff, installed}, {cases: 216, handedOff: 24, installed: 1})
})

test('modeled Squirrel rejects a signed RC to stable update even if the app misses the running RC', async (t) => {
  const run = fixture(t)
  const {actual, verify} = await run({...good, current: '1.10.0-rc.1'}, () => true)
  assert.throws(verify, assert.AssertionError)
  assert.equal(actual.native, true)
  assert.deepEqual(actual.state, {status: 'error', reason: 'installer'})
  assert.equal(actual.staged, undefined)
  assert.equal(actual.restarts, 0)
})

test('digest, plist and missing ZIP transfer failures have distinct reasons and block restart', async (t) => {
  const run = fixture(t)
  for (const fault of [{wrongHash: true}, {wrongPlist: true}, {missingTransfer: true}]) {
    const result = await run({...good, ...fault})
    result.verify()
  }
})

test('the same contract rejects planted faults in isolated fixtures', async (t) => {
  const mutants: [string, Fault | Selection, Partial<Offer>][] = [
    ['string comparison', (current, target) => target > current, {}],
    ['skip signature', 'skip signature', {signature: 'invalid'}],
    ['allow downgrade', (current, target) => target !== current, {current: '1.0.1', target: '1.0.0'}],
    ['verify A, install B', 'swap at install', {}],
    ['accept all', 'accept all', {current: '1.10.1', signature: 'missing'}],
    ['reject all', 'reject all', {}],
    ['constant version', (current) => semver.gt('1.0.0', current), {current: '1.0.0', target: '1.0.1'}],
  ]
  for (const [name, fault, change] of mutants) {
    await t.test(name, async (t) => {
      const run = fixture(t)
      const offer = {...good, ...change}
      const control = await run(offer)
      control.verify()
      const mutant = await run(offer, fault)
      assert.throws(mutant.verify, assert.AssertionError)
      const {actual, expected} = mutant
      if (fault === 'swap at install') {
        assert.equal(actual.restarts, 1)
        assert.equal(actual.staged, expected.staged)
        assert.ok(actual.installed)
        assert.notEqual(actual.installed, expected.installed)
      } else {
        assert.notEqual(actual.restarts, expected.restarts)
      }
    })
  }
})

test('generated feed versions agree with node-semver on their common strict SemVer domain', async (t) => {
  const seed = 20261220
  t.diagnostic(`seed=${seed}, 256 pairs plus fixed regressions`)
  let state = seed
  const pick = <T>(values: T[]) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return values[Math.floor(state / 2 ** 32 * values.length)]
  }
  const number = () => pick([0, 1, 2, 9, 10, 11, 99, 100, 65536])
  const core = () => `${number()}.${number()}.${number()}`
  const version = (base: string) => base + pick(['', '-alpha', '-alpha.1', '-rc', '-rc.2', '-rc.10', '-rc.beta', '-0']) + pick(['', '+build.3'])
  const temp = directory(t)
  const bytes = Buffer.from('version fixture')
  const sha256 = digest(bytes)
  let target: string
  let requests: string[]
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    requests.push(url.href)
    if (url.href === feed) return Response.json({version: target, url: './Barkever.zip', sha256})
    return new Response(new Uint8Array(bytes))
  })
  async function compare(current: string, candidate: string) {
    target = candidate
    requests = []
    const stages: string[] = []
    const installer = {stage: async (_path: string, version: string) => { stages.push(version) }, restart() {}}
    const updater = createUpdater({...options, temp, installer, version: current})
    const valid = semver.valid(target) !== null
    const newer = valid && semver.gt(target, current)
    const eligible = newer && squirrelVersions(current, target)
    const expected = !valid ? {status: 'error', reason: 'manifest'} : !newer ? {status: 'current'}
      : eligible ? {status: 'ready', version: target} : {status: 'error', reason: 'version-format'}
    assert.deepEqual({result: await updater.check(), requests, stages}, {
      result: expected, requests: eligible ? [feed, new URL('./Barkever.zip', feed).href] : [feed], stages: eligible ? [target] : [],
    }, `seed=${seed} ${current} → ${target}`)
  }
  await compare('1.9.0', '1.10.0')
  await compare('1.0.0-2', '1.0.0-10')
  await compare('1.0.0', '1.0.0+new')
  for (let i = 0; i < 256; i++) {
    const base = core()
    const next = version(pick([base, base, core()]))
    await compare(version(base), pick([next, next, next, '0' + next, next + '..']))
  }
})
