import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {generateKeyPairSync, hash, sign, verify} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {appendFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync} from 'node:fs'
import {ServerResponse} from 'node:http'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {squirrelInstaller} from './update-install.ts'
import {createUpdater} from './updater.ts'

const require = createRequire(import.meta.url)
const plist = require('plist')
const semver = require('semver')
const {Open} = require('unzipper')
const file = 'Barkever.app/Contents/Info.plist'
const bundle = 'no.guerrilla.barkever'
const team = 'TESTTEAM01'

function archive(cwd: string, version: string) {
  mkdirSync(join(cwd, 'Barkever.app/Contents'), {recursive: true})
  writeFileSync(join(cwd, file), plist.build({
    CFBundleIdentifier: bundle, CFBundleShortVersionString: version, FixtureTeam: team,
  }))
  const data = 'Barkever.app/Contents/data'
  writeFileSync(join(cwd, data), Buffer.alloc(2 * 1024 * 1024))
  return execFileSync('/usr/bin/zip', ['-X0q', '-', file, data], {cwd, maxBuffer: 4 * 1024 * 1024})
}

function fixtureIdentity(archives: Buffer[]) {
  const {publicKey, privateKey} = generateKeyPairSync('ed25519')
  const signatures = archives.map((zip) => sign(null, zip, privateKey))
  return async (zip: Buffer) => {
    if (!signatures.some((signature) => verify(null, zip, publicKey, signature))) return undefined
    const entries = await Open.buffer(zip)
    const info = entries.files.find((entry: {path: string}) => entry.path === file)
    const identity = plist.parse((await info.buffer()).toString())
    if (identity.CFBundleIdentifier === bundle && identity.FixtureTeam === team) return identity.CFBundleShortVersionString
  }
}

type Swap = (path: string, older: Buffer, t: TestContext) => void

async function handoff(t: TestContext, swap?: Swap | 'early success', reason: 'integrity' | 'transfer' | 'restart-required' = 'integrity') {
  const root = mkdtempSync(join(tmpdir(), 'barkever-handoff-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const temp = join(root, 'downloads')
  mkdirSync(temp)
  const current = '1.1.0'
  const version = '1.2.0'
  const original = archive(root, version)
  const older = archive(root, '1.0.0')
  assert.equal(original.length, older.length)
  const signedVersion = fixtureIdentity([original, older])
  assert.equal(await signedVersion(original), version)
  const downgrade = await signedVersion(older)
  assert.equal(downgrade, '1.0.0')
  assert.ok(semver.lt(downgrade, current))
  const feed = 'https://updates.example.invalid/update.json'
  const sha256 = hash('sha256', original)
  const localFetch = globalThis.fetch
  const remote = t.mock.method(globalThis, 'fetch', async (url: URL) => url.href === feed
    ? Response.json({version, url: './Barkever.zip', sha256})
    : new Response(new Uint8Array(original)))

  let endpoint = ''
  let transfer: Promise<void> | undefined
  let received: Buffer | undefined
  let receivedVersion: string | undefined
  const native = Object.assign(new EventEmitter(), {
    setFeedURL({url}: {url: string}) { endpoint = url },
    checkForUpdates() {
      transfer = (async () => {
        assert.equal(new URL(endpoint).hostname, '127.0.0.1')
        const entry = await (await localFetch(endpoint)).json()
        assert.equal(entry.sha256, sha256)
        assert.equal(entry.size, original.length)
        assert.equal(entry.url, `${endpoint}/Barkever.zip`)
        if (swap === 'early success') {
          native.emit('update-downloaded')
          return
        }
        const [folder] = readdirSync(temp)
        swap?.(join(temp, folder, 'Barkever.zip'), older, t)
        try {
          const response = await localFetch(entry.url)
          if (response.ok) received = Buffer.from(await response.arrayBuffer())
        } catch {
          received = undefined
        }
        receivedVersion = received && await signedVersion(received)
        native.emit(receivedVersion ? 'update-downloaded' : 'error')
      })()
      void transfer.catch(() => native.emit('error'))
    },
    quitAndInstall: t.mock.fn(),
  })
  const updater = createUpdater({
    platform: 'darwin', signed: true, packaged: true, testMode: false, version: current,
    feed, temp, installer: squirrelInstaller(native),
  })
  const result = await updater.check()
  assert.ok(transfer, 'the real ZIP and plist checks must pass before substitution')
  await transfer
  if (reason === 'restart-required') {
    native.emit('update-downloaded')
    const retries = [await updater.check(), await updater.check()]
    assert.equal(remote.mock.callCount(), 2, 'only the original manifest and ZIP should be requested')
    for (const retry of retries) assert.deepEqual(retry, {status: 'error', reason})
  }
  updater.install()
  assert.deepEqual(readdirSync(temp), [])
  if (swap) {
    const state = result.status === 'error' ? result.reason : result.status
    t.diagnostic(`current=${current} offered=${version} signedZIP=${receivedVersion ?? 'none'} result=${state} restarts=${native.quitAndInstall.mock.callCount()}`)
    assert.deepEqual(result, {status: 'error', reason})
    assert.equal(received?.length, undefined)
    assert.equal(native.quitAndInstall.mock.callCount(), 0)
  } else {
    assert.deepEqual(result, {status: 'ready', version})
    assert.equal(receivedVersion, version)
    assert.ok(received?.equals(original))
    assert.equal(native.quitAndInstall.mock.callCount(), 1)
  }
}

test('the loopback client receives the complete verified ZIP across multiple blocks', async (t) => handoff(t))
test('a native success event without a ZIP transfer cannot enable restart', async (t) => handoff(t, 'early success', 'transfer'))

function afterFirstBlock(change: (path: string, older: Buffer, response: ServerResponse) => void): Swap {
  return (path, older, t) => {
    const write = ServerResponse.prototype.write
    let changed = false
    t.mock.method(ServerResponse.prototype, 'write', function (this: ServerResponse, ...args: Parameters<typeof write>) {
      const result = Reflect.apply(write, this, args)
      if (!changed && this.getHeader('Content-Type') === 'application/zip') {
        changed = true
        change(path, older, this)
      }
      return result
    })
    t.after(() => assert.ok(changed))
  }
}

test('a timeout during ZIP transfer blocks further downloads and installation until relaunch', async (t) => {
  const timers = t.mock.method(globalThis, 'setTimeout')
  await handoff(t, afterFirstBlock(() => {
    const expire = timers.mock.calls.find((call) => call.arguments[1] === 120_000)?.arguments[0]
    assert.ok(typeof expire === 'function')
    expire()
  }), 'restart-required')
})

const swaps: Record<string, Swap> = {
  'rename an older signed same-size ZIP over Barkever.zip': (path, older) => {
    writeFileSync(path + '.other', older)
    renameSync(path + '.other', path)
  },
  'overwrite the same inode with an older same-size ZIP': (path, older) => writeFileSync(path, older),
  'append a byte beyond the verified length': (path) => appendFileSync(path, Buffer.of(0)),
  'overwrite later blocks after the first verified block is sent': afterFirstBlock((path, older) => writeFileSync(path, older)),
}

const interruptions: Record<string, Swap> = {
  'truncate the file during streaming': afterFirstBlock((path) => truncateSync(path)),
  'break the connection during streaming': afterFirstBlock((_path, _older, response) => response.destroy()),
  'lose the file before opening it': (path) => renameSync(path, path + '.other'),
  'replace the checked path with a symlink to the original bytes': (path) => {
    renameSync(path, path + '.other')
    symlinkSync(path + '.other', path)
  },
}

for (const [name, swap] of Object.entries(swaps))
  test(`no restart after plist verification if we ${name}`, async (t) => handoff(t, swap))

for (const [name, swap] of Object.entries(interruptions))
  test(`no restart after plist verification if we ${name}`, async (t) => handoff(t, swap, 'transfer'))
