import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {EventEmitter, once} from 'node:events'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {createServer, ServerResponse, type RequestListener} from 'node:http'
import {tmpdir} from 'node:os'
import {basename, dirname, join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {squirrelInstaller} from './update-install.ts'
import {createUpdater, type UpdateState} from './updater.ts'

const archive = Buffer.from('synthetic Barkever update')
const sha256 = createHash('sha256').update(archive).digest('hex')
const release = {version: '1.10.0', url: './Barkever.zip', sha256}

async function fixture(t: TestContext, serve?: RequestListener) {
  const requests: string[] = []
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    requests.push(path)
    if (serve) return serve(request, response)
    if (path === '/Barkever.zip') return response.end(archive)
    response.end(JSON.stringify(release))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/update.json`
  const temp = await mkdtemp(join(tmpdir(), 'barkever-updater-test-'))
  t.after(() => rm(temp, {recursive: true, force: true}))
  const states: UpdateState[] = []
  const stage = t.mock.fn(async (path: string, version: string, digest: string) => {
    assert.deepEqual(await readdir(dirname(path)), [basename(path)])
    assert.equal(basename(path), 'Barkever.zip')
    assert.deepEqual(await readFile(path), archive)
    assert.equal(version, release.version)
    assert.equal(digest, sha256)
  })
  const restart = t.mock.fn((_onError: () => void) => {})
  return {
    options: {platform: 'darwin', packaged: true, signed: true, testMode: false, version: '1.9.0', feed: url, feedOverride: url, temp, installer: {stage, restart}, report: (state: UpdateState) => states.push(state)},
    requests, stage, restart, states, temp, url,
  }
}

test('a newer release is verified and atomically staged once, then handed off for restart', async (t) => {
  const {options, requests, stage, restart, states, temp} = await fixture(t)
  const updater = createUpdater(options)
  const check = updater.check()
  assert.strictEqual(updater.check(), check)
  updater.install()
  assert.equal(restart.mock.callCount(), 0)
  assert.deepEqual(await check, {status: 'ready', version: release.version})
  assert.deepEqual(await updater.check(), {status: 'ready', version: release.version})
  assert.deepEqual(requests, ['/update.json', '/Barkever.zip'])
  assert.equal(stage.mock.callCount(), 1)
  assert.deepEqual(await readdir(temp), [])
  assert.equal(restart.mock.callCount(), 0)
  updater.install()
  updater.install()
  assert.equal(restart.mock.callCount(), 1)
  assert.deepEqual(states.map(({status}) => status), ['checking', 'ready', 'installing'])
})

test('a 204 feed leaves the app up to date without a download', async (t) => {
  const {options, requests, stage} = await fixture(t, (_req, res) => res.writeHead(204).end())
  assert.deepEqual(await createUpdater(options).check(), {status: 'current'})
  assert.deepEqual(requests, ['/update.json'])
  assert.equal(stage.mock.callCount(), 0)
})

test('SemVer precedence rejects older and equal releases before requesting their artifacts', async (t) => {
  for (const [version, current] of [
    ['1.8.9', '1.9.0'], ['1.9.0', '1.9.0'], ['1.9.0+rebuilt', '1.9.0'], ['1.9.0-rc.1', '1.9.0'],
    ['1.9.0-rc.2', '1.9.0-rc.10'], ['1.9.0-rc.1', '1.9.0-rc.beta'], ['1.9.0-rc', '1.9.0-rc.1'],
    ['9007199254740992.0.0', '9007199254740993.0.0'],
  ]) {
    await t.test(`${version} vs ${current}`, async (t) => {
      const {options, requests, stage, temp} = await fixture(t, (_req, res) => res.end(JSON.stringify({...release, version})))
      assert.deepEqual(await createUpdater({...options, version: current}).check(), {status: 'current'})
      assert.deepEqual(requests, ['/update.json'])
      assert.equal(stage.mock.callCount(), 0)
      assert.deepEqual(await readdir(temp), [])
    })
  }
})

test('unsupported Squirrel versions consistently require a DMG without downloading the ZIP', async (t) => {
  for (const [current, target] of [
    ['1.10.0-rc.1', '1.10.0'], ['1.9.0', '1.10.0-rc.1'],
    ['1.9.0+build.1', '1.10.0'], ['1.9.0', '1.10.0+build.2'],
  ]) {
    await t.test(`${current} → ${target}`, async (t) => {
      let version = target
      const {options, requests, stage, restart, temp} = await fixture(t, (req, res) => {
        res.end(req.url === '/Barkever.zip' ? archive : JSON.stringify({...release, version}))
      })
      const updater = createUpdater({...options, version: current})
      for (let i = 0; i < 2; i++) {
        assert.deepEqual(await updater.check(), {status: 'error', reason: 'version-format'})
        updater.install()
      }
      assert.deepEqual(requests, ['/update.json', '/update.json'])
      assert.equal(stage.mock.callCount(), 0)
      assert.equal(restart.mock.callCount(), 0)
      assert.deepEqual(await readdir(temp), [])
      if (current === options.version) {
        version = release.version
        assert.deepEqual(await updater.check(), {status: 'ready', version})
        assert.deepEqual(requests.slice(2), ['/update.json', '/Barkever.zip'])
        assert.equal(stage.mock.callCount(), 1)
      }
    })
  }
})

test('malformed feeds and invalid versions fail with a bounded, fixed error', async (t) => {
  for (const body of [
    '{not JSON', 'null', '[]', '{}', JSON.stringify({...release, sha256: 'bad'}),
    ...['v2.0.0', '2.00.0', '2.0', '2.0.0-01', '2.0.0+bad+id', '2.0.0\n', '2.0.0-rc..1'].map((version) => JSON.stringify({...release, version})),
    ' '.repeat(65_537),
  ]) {
    await t.test(body.slice(0, 90).trim() || 'oversized manifest', async (t) => {
      const {options, requests, stage} = await fixture(t, (_req, res) => res.end(body))
      assert.deepEqual(await createUpdater(options).check(), {status: 'error', reason: 'manifest'})
      assert.deepEqual(requests, ['/update.json'])
      assert.equal(stage.mock.callCount(), 0)
    })
  }
})

test('a malformed installed version fails before contacting the feed', async (t) => {
  const {options, requests} = await fixture(t)
  assert.deepEqual(await createUpdater({...options, version: '1.09.0'}).check(), {status: 'error', reason: 'version'})
  assert.deepEqual(requests, [])
})

test('a mismatched SHA-256 leaves no staged artifact and never reaches the installer', async (t) => {
  const {options, requests, stage, restart, temp} = await fixture(t, (req, res) => {
    res.end(req.url === '/Barkever.zip' ? 'changed bytes' : JSON.stringify(release))
  })
  const updater = createUpdater(options)
  assert.deepEqual(await updater.check(), {status: 'error', reason: 'integrity'})
  assert.deepEqual(requests, ['/update.json', '/Barkever.zip'])
  assert.deepEqual(await readdir(temp), [])
  assert.equal(stage.mock.callCount(), 0)
  updater.install()
  assert.equal(restart.mock.callCount(), 0)
})

test('connection failures report a safe error and allow a later retry', async (t) => {
  let reachable = false
  const {options, requests, stage, temp} = await fixture(t, (req, res) => {
    if (!reachable) return req.socket.destroy()
    res.end(req.url === '/Barkever.zip' ? archive : JSON.stringify(release))
  })
  const updater = createUpdater(options)
  assert.deepEqual(await updater.check(), {status: 'error', reason: 'feed'})
  assert.deepEqual(await readdir(temp), [])
  assert.equal(stage.mock.callCount(), 0)
  reachable = true
  assert.deepEqual(await updater.check(), {status: 'ready', version: release.version})
  assert.deepEqual(requests, ['/update.json', '/update.json', '/Barkever.zip'])
})

test('an interrupted archive and installer failures clean up and redact errors', async (t) => {
  let complete = false
  const {options, stage, temp} = await fixture(t, (req, res) => {
    if (req.url !== '/Barkever.zip') return res.end(JSON.stringify(release))
    res.setHeader('Content-Length', archive.length)
    res.end(complete ? archive : archive.subarray(0, 1))
    if (!complete) res.socket?.destroy()
  })
  assert.deepEqual(await createUpdater(options).check(), {status: 'error', reason: 'download'})
  assert.equal(stage.mock.callCount(), 0)
  assert.deepEqual(await readdir(temp), [])
  complete = true
  const installer = {...options.installer, stage: async () => { throw new Error('private staging details') }}
  assert.deepEqual(await createUpdater({...options, installer}).check(), {status: 'error', reason: 'installer'})
  assert.deepEqual(await readdir(temp), [])

  const updater = createUpdater({...options, installer: {...options.installer, restart: (onError) => onError()}})
  await updater.check()
  updater.install()
  assert.deepEqual(updater.state, {status: 'error', reason: 'installer'})
})

test('development, ad hoc or unsigned builds, and tests make no requests unless explicitly overridden', async (t) => {
  const {options, requests} = await fixture(t)
  for (const guard of [{packaged: false}, {signed: false}, {testMode: true}]) {
    const updater = createUpdater({...options, ...guard, feedOverride: undefined})
    assert.deepEqual(updater.state, {status: 'disabled'})
    assert.deepEqual(await updater.check(), {status: 'disabled'})
  }
  assert.deepEqual(await createUpdater({...options, platform: 'linux'}).check(), {status: 'disabled'})
  assert.deepEqual(requests, [])
  const rehearsal = createUpdater({...options, packaged: false, signed: false, testMode: true})
  assert.deepEqual(await rehearsal.check(), {status: 'ready', version: release.version})
})

test('only a local override allows HTTP, including the artifact and redirect destinations', async (t) => {
  const {options, url, requests} = await fixture(t, (req, res) => {
    if (req.url === '/update.json') return res.end(JSON.stringify(release))
    res.writeHead(302, {Location: 'http://example.invalid/Barkever.zip'}).end()
  })
  for (const feedOverride of [undefined, url.replace('127.0.0.1', '127.0.0.2'), url.replace('127.0.0.1', 'localhost.example.invalid'), url.replace('://', '://user:pass@')]) {
    assert.deepEqual(await createUpdater({...options, feedOverride}).check(), {status: 'error', reason: 'transport'})
  }
  assert.deepEqual(requests, [])
  assert.deepEqual(await createUpdater(options).check(), {status: 'error', reason: 'transport'})
  assert.deepEqual(requests, ['/update.json', '/Barkever.zip'])
})

test('a signed production build follows HTTPS redirects and rejects HTTPS downgrades before requesting them', async (t) => {
  const {options, stage} = await fixture(t)
  const feed = 'https://releases.example.invalid/latest/update.json'
  const zip = 'https://releases.example.invalid/latest/Barkever.zip'
  let target = 'https://cdn.example.invalid/archive'
  const fetch = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(init.redirect, 'manual')
    switch (url.href) {
      case feed: return Response.redirect('https://cdn.example.invalid/manifest')
      case 'https://cdn.example.invalid/manifest': return Response.json(release)
      case zip: return Response.redirect(target)
      case 'https://cdn.example.invalid/archive': return new Response(archive.toString())
      default: return assert.fail('Unexpected update request')
    }
  })
  const production = {...options, feed, feedOverride: undefined}
  assert.deepEqual(await createUpdater(production).check(), {status: 'ready', version: release.version})
  assert.equal(stage.mock.callCount(), 1)
  target = 'http://127.0.0.1/Barkever.zip'
  assert.deepEqual(await createUpdater(production).check(), {status: 'error', reason: 'transport'})
  assert.equal(fetch.mock.callCount(), 7)
  assert.equal(stage.mock.callCount(), 1)
})

test('the native installer reads only the verified local archive and stages it before relaunch', async (t) => {
  const {options, temp} = await fixture(t)
  let feed: string
  let nativeFailure: unknown
  let rejectNative = false
  const native = Object.assign(new EventEmitter(), {
    setFeedURL: ({url}: {url: string}) => { feed = url },
    checkForUpdates: t.mock.fn(() => {
      if (rejectNative) {
        native.emit('error', new Error('private native details'))
        return
      }
      void (async () => {
        const url = new URL(feed)
        assert.equal(url.hostname, '127.0.0.1')
        assert.equal((await fetch(url.origin)).status, 404)
        const response = await fetch(url)
        const entry = await response.json()
        assert.equal(entry.name, release.version)
        assert.equal(entry.sha256, sha256)
        const download = await fetch(entry.url)
        assert.equal(download.headers.get('content-type'), 'application/zip')
        assert.deepEqual(Buffer.from(await download.arrayBuffer()), archive)
        native.emit('update-downloaded')
      })().catch((error) => {
        nativeFailure = error
        native.emit('error', error)
      })
    }),
    quitAndInstall: t.mock.fn(),
  })
  let bundleVersion = '1.8.0'
  const installer = squirrelInstaller(native, async (_path, version) => assert.equal(bundleVersion, version))
  const updater = createUpdater({...options, installer})
  assert.deepEqual(await updater.check(), {status: 'error', reason: 'installer'})
  assert.equal(native.checkForUpdates.mock.callCount(), 0)
  bundleVersion = release.version
  rejectNative = true
  assert.deepEqual(await updater.check(), {status: 'error', reason: 'installer'})
  assert.deepEqual(await readdir(temp), [])
  rejectNative = false
  assert.deepEqual(await updater.check(), {status: 'ready', version: release.version}, String(nativeFailure ?? ''))
  assert.equal(native.quitAndInstall.mock.callCount(), 0)
  updater.install()
  assert.equal(native.quitAndInstall.mock.callCount(), 1)
})

test('a native rejection after the last ZIP write but before response finish is an installer failure', async (t) => {
  const {options} = await fixture(t)
  let feed: string
  let download: Promise<ArrayBuffer> | undefined
  const native = Object.assign(new EventEmitter(), {
    setFeedURL: ({url}: {url: string}) => { feed = url },
    checkForUpdates() {
      download = fetch(`${feed}/Barkever.zip`).then((response) => response.arrayBuffer())
      void download.catch(() => native.emit('error'))
    },
    quitAndInstall: t.mock.fn(),
  })
  const end = ServerResponse.prototype.end
  t.mock.method(ServerResponse.prototype, 'end', function (this: ServerResponse, ...args: Parameters<typeof end>) {
    if (this.getHeader('Content-Type') === 'application/zip') native.emit('error')
    return Reflect.apply(end, this, args)
  })
  const installer = squirrelInstaller(native, async () => {})
  const updater = createUpdater({...options, installer})
  assert.deepEqual(await updater.check(), {status: 'error', reason: 'installer'})
  assert.ok(download)
  assert.deepEqual(Buffer.from(await download), archive)
  updater.install()
  assert.equal(native.quitAndInstall.mock.callCount(), 0)
})
