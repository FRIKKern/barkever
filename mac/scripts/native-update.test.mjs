import assert from 'node:assert/strict'
import {execFile, execFileSync, spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createReadStream, readFileSync} from 'node:fs'
import {copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {homedir, tmpdir} from 'node:os'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {test} from 'node:test'
import {setTimeout} from 'node:timers/promises'
import {promisify} from 'node:util'
import {sha256} from './signature.mjs'

const run = promisify(execFile)
const runApple = (file, args) => execFileSync(file, args, {timeout: 30_000, encoding: 'utf8'})
const CURRENT = '1.0.0'
const TARGET = '1.1.0'
const PLIST = 'Contents/Info.plist'
const EXECUTABLE = 'Contents/MacOS/Barkever'

async function bundle(electron, app, id, version, config) {
  await run('/bin/cp', ['-cR', electron, app])
  await rename(join(app, 'Contents/MacOS/Electron'), join(app, EXECUTABLE))
  const plist = join(app, PLIST)
  for (const [key, value] of Object.entries({CFBundleIdentifier: id, CFBundleExecutable: 'Barkever', CFBundleShortVersionString: version, CFBundleVersion: version}))
    runApple('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist])
  runApple('/usr/bin/plutil', ['-replace', 'ElectronSquirrelPreventDowngrades', '-bool', 'true', plist])
  const resources = join(app, 'Contents/Resources/app')
  await mkdir(resources)
  await Promise.all([
    ...['menu.ts', 'update-install.ts', 'updater.ts', 'ai/model-test-env.cjs', 'ai/model-test-network.cjs'].map((file) =>
      copyFile(new URL(`../src/${file}`, import.meta.url), join(resources, file.split('/').at(-1)))),
    copyFile(new URL('../test/updater-app.mjs', import.meta.url), join(resources, 'main.mjs')),
    writeFile(join(resources, 'package.json'), JSON.stringify({name: 'barkever-update-fixture', version, type: 'module', main: 'main.mjs'})),
    writeFile(join(resources, 'fixture.json'), JSON.stringify(config)),
  ])
  runApple('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app])
  runApple('/usr/bin/codesign', ['--force', '--sign', '-', '-r', `=designated => identifier "${id}"`, app])
}

test('Squirrel replaces the installed Barkever bundle and relaunches the newer build', {skip: process.platform !== 'darwin', timeout: 150_000}, async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'barkever-native-update-'))
  const id = `no.guerrilla.barkever.update-fixture.${randomUUID()}`
  const job = `${id}.ShipIt`
  const cache = join(homedir(), 'Library/Caches', job)
  const server = createServer()
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await closed
    spawnSync('/bin/launchctl', ['remove', job], {timeout: 5000, stdio: 'ignore'})
    await rm(cache, {recursive: true, force: true})
    await rm(root, {recursive: true, force: true, maxRetries: 5})
  })
  const electron = join(createRequire(import.meta.url)('electron'), '../../..')
  const installed = join(root, 'Applications', 'Barkever.app')
  const update = join(root, 'release', 'Barkever.app')
  const archive = join(root, 'Barkever.zip')
  await Promise.all([mkdir(join(installed, '..')), mkdir(join(update, '..'))])

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const feed = `http://127.0.0.1:${server.address().port}/update.json`
  const config = {root, feed, target: TARGET}
  await bundle(electron, installed, id, CURRENT, config)
  await bundle(electron, update, id, TARGET, config)
  await run('/usr/bin/ditto', ['-c', '-k', '--zlibCompressionLevel', '0', '--sequesterRsrc', '--keepParent', update, archive], {timeout: 45_000})
  const {size} = await stat(archive)
  const digest = await sha256(archive)
  const requests = []
  server.on('request', (req, res) => {
    requests.push(`${req.method} ${req.url}`)
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (req.url === '/update.json') return res.end(JSON.stringify({version: TARGET, url: './Barkever.zip', sha256: digest}))
    if (req.url === '/Barkever.zip') {
      res.writeHead(200, {'Content-Type': 'application/zip', 'Content-Length': size})
      void pipeline(createReadStream(archive), res).catch(() => {})
      return
    }
    res.writeHead(404).end()
  })

  const executable = join(installed, EXECUTABLE)
  await run(executable, [], {env: {HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin', BARKEVER_TEST_AI_BIN: ''}, timeout: 60_000, signal: t.signal})
  const events = join(root, 'events.jsonl')
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline && readFileSync(events, 'utf8').trimEnd().split('\n').length < 5) {
    await setTimeout(100, undefined, {signal: t.signal})
  }
  const [oldApp, checking, ready, installing, newApp, ...extra] = (await readFile(events, 'utf8')).trimEnd().split('\n').map(JSON.parse)
  const installedVersion = runApple('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-n', '-o', '-', join(installed, PLIST)])
  if (newApp?.version !== TARGET) {
    for (const file of ['ShipIt_stdout.log', 'ShipIt_stderr.log']) {
      const log = await readFile(join(cache, file), 'utf8').catch(() => '')
      if (log) t.diagnostic(log)
    }
  }
  assert.deepEqual(oldApp, {version: CURRENT, pid: oldApp.pid, executable, packaged: true})
  assert.deepEqual([checking, ready, installing], [{status: 'checking'}, {status: 'ready', version: TARGET}, {status: 'installing'}])
  assert.equal(installedVersion, TARGET, 'ShipIt did not replace the installed bundle')
  assert.ok(newApp, 'ShipIt did not relaunch the app')
  assert.deepEqual(newApp, {version: TARGET, pid: newApp.pid, executable, packaged: true})
  assert.notEqual(newApp.pid, oldApp.pid)
  assert.deepEqual(extra, [])
  assert.deepEqual(requests, ['GET /update.json', 'GET /Barkever.zip'])
})
