import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {hash} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {appendFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {ServerResponse} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {squirrelInstaller} from './update-install.ts'
import {createUpdater} from './updater.ts'

function archive(cwd: string, version: string) {
  const file = 'Barkever.app/Contents/Info.plist'
  mkdirSync(join(cwd, 'Barkever.app/Contents'), {recursive: true})
  writeFileSync(join(cwd, file), `<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>no.guerrilla.barkever</string>
    <key>CFBundleShortVersionString</key><string>${version}</string>
  </dict></plist>`)
  const data = 'Barkever.app/Contents/data'
  writeFileSync(join(cwd, data), Buffer.alloc(2 * 1024 * 1024))
  return execFileSync('/usr/bin/zip', ['-X0q', '-', file, data], {cwd, maxBuffer: 4 * 1024 * 1024})
}

type Swap = (path: string, older: Buffer, t: TestContext) => void

async function handoff(t: TestContext, swap?: Swap | 'early success') {
  const root = mkdtempSync(join(tmpdir(), 'barkever-handoff-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const temp = join(root, 'downloads')
  mkdirSync(temp)
  const version = '1.2.0'
  const original = archive(root, version)
  const older = archive(root, '1.0.0')
  assert.equal(original.length, older.length)
  assert.notDeepEqual(original, older)
  const feed = 'https://updates.example.invalid/update.json'
  const sha256 = hash('sha256', original)
  const localFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url: URL) => url.href === feed
    ? Response.json({version, url: './Barkever.zip', sha256})
    : new Response(new Uint8Array(original)))

  let endpoint = ''
  let transfer: Promise<void> | undefined
  let received: Buffer | undefined
  const native = Object.assign(new EventEmitter(), {
    setFeedURL({url}: {url: string}) { endpoint = url },
    checkForUpdates() {
      transfer = (async () => {
        assert.equal(new URL(endpoint).hostname, '127.0.0.1')
        const entry = await (await localFetch(endpoint)).json()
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
        native.emit(received ? 'update-downloaded' : 'error')
      })()
      void transfer.catch(() => native.emit('error'))
    },
    quitAndInstall: t.mock.fn(),
  })
  const updater = createUpdater({
    platform: 'darwin', signed: true, packaged: true, testMode: false, version: '1.1.0',
    feed, temp, installer: squirrelInstaller(native),
  })
  const result = await updater.check()
  assert.ok(transfer, 'the real ZIP and plist checks must pass before substitution')
  await transfer
  updater.install()
  assert.deepEqual(readdirSync(temp), [])
  if (swap) {
    assert.deepEqual(result, {status: 'error', reason: 'integrity'})
    assert.equal(received, undefined)
    assert.equal(native.quitAndInstall.mock.callCount(), 0)
  } else {
    assert.deepEqual(result, {status: 'ready', version})
    assert.deepEqual(received, original)
    assert.equal(native.quitAndInstall.mock.callCount(), 1)
  }
}

test('the loopback client receives the complete verified ZIP across multiple blocks', async (t) => handoff(t))
test('a native success event without a ZIP transfer cannot enable restart', async (t) => handoff(t, 'early success'))

const swaps: Record<string, Swap> = {
  'rename an older same-size ZIP over the checked path': (path, older) => {
    writeFileSync(path + '.other', older)
    renameSync(path + '.other', path)
  },
  'overwrite the same inode with an older same-size ZIP': (path, older) => writeFileSync(path, older),
  'append a byte beyond the verified length': (path) => appendFileSync(path, Buffer.of(0)),
  'overwrite later blocks after the first verified block is sent': (path, older, t) => {
    const write = ServerResponse.prototype.write
    let changed = false
    t.mock.method(ServerResponse.prototype, 'write', function (this: ServerResponse, ...args: Parameters<typeof write>) {
      const result = Reflect.apply(write, this, args)
      if (!changed && this.getHeader('Content-Type') === 'application/zip') {
        changed = true
        writeFileSync(path, older)
      }
      return result
    })
    t.after(() => assert.ok(changed))
  },
  'replace the checked path with a symlink to the original bytes': (path) => {
    renameSync(path, path + '.other')
    symlinkSync(path + '.other', path)
  },
}

for (const [name, swap] of Object.entries(swaps))
  test(`no restart after plist verification if we ${name}`, async (t) => handoff(t, swap))
