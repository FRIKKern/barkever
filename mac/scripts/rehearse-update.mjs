#!/usr/bin/env node
import {_electron as electron} from '@playwright/test'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {homedir, tmpdir} from 'node:os'
import {basename, dirname, join, resolve} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {fakeCliDigests} from '../test/fake-bin.mjs'
import {assertBrowserAllowed} from '../../scripts/no-browser.mjs'

const [installedDir, updateDir, ...rest] = process.argv.slice(2).map((dir) => dir && resolve(dir))
if (!installedDir || !updateDir || rest.length) throw new Error('Usage: node mac/scripts/rehearse-update.mjs <installed artifact folder> <update artifact folder>')
assertBrowserAllowed()

const BUNDLE = 'no.guerrilla.barkever'
const SHIPIT = `${BUNDLE}.ShipIt`
const root = mkdtempSync(join(realpathSync(tmpdir()), 'barkever-update-rehearsal-'))
const evidence = join(root, '..', `${basename(root)}-evidence`)
const home = join(root, 'home')
const app = join(root, 'Applications', 'Barkever.app')
const mount = join(root, 'mount')
const data = join(home, 'Library', 'Application Support', 'Barkever')
const caches = [join(homedir(), 'Library/Caches', BUNDLE), join(homedir(), 'Library/Caches', SHIPIT)]
const cachesBefore = caches.filter((dir) => existsSync(dir))
const rows = []
const log = []

const said = (cmd, args) => spawnSync(cmd, args, {encoding: 'utf8', timeout: 120_000})
const sh = (cmd, args) => {
  const r = said(cmd, args)
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} failed: ${(r.stderr + r.stdout).trim()}`)
  return (r.stdout + r.stderr).trim()
}
const record = (title, text) => log.push(`## ${title}\n\n\`\`\`\n${text.trim().replaceAll(root, '<rehearsal>')}\n\`\`\`\n`)
const mounted = () => said('hdiutil', ['info']).stdout.includes(mount)
const step = async (name, fn) => {
  const started = Date.now()
  const detail = await fn()
  rows.push([name, 'pass', `${Date.now() - started} ms`, detail])
}

function artifact(dir) {
  const manifest = readdirSync(dir).find((file) => /^update-[a-z0-9_]+\.json$/.test(file))
  if (!manifest) throw new Error(`no update-<arch>.json in ${dir}; pass a developer-id artifact folder from release.yml`)
  const release = JSON.parse(readFileSync(join(dir, manifest), 'utf8'))
  const dmg = join(dir, `Barkever-${release.version}-${manifest.slice(7, -5)}.dmg`)
  const zip = join(dir, basename(release.url))
  for (const file of [dmg, zip]) if (!existsSync(file)) throw new Error(`missing ${file}`)
  return {dir, manifest, release, dmg, zip}
}

function signature(path, kind) {
  const dv = said('codesign', ['-dv', '--verbose=4', path])
  const verify = kind === 'app' ? sh('codesign', ['--verify', '--deep', '--strict', '--verbose', path]) : sh('codesign', ['--verify', '--strict', '--verbose', path])
  const stapler = said('xcrun', ['stapler', 'validate', path])
  const staple = `${stapler.stdout}${stapler.stderr}`.trim()
  if (kind === 'dmg' && stapler.status !== 0) throw new Error(`no stapled ticket on ${path}`)
  const spctl = sh('spctl', ['--assess', '-vv', ...(kind === 'app' ? ['--type', 'execute'] : ['--type', 'open', '--context', 'context:primary-signature']), path])
  const lines = dv.stderr.split('\n').filter((line) => /^(Identifier|Format|CodeDirectory|Authority|Timestamp|TeamIdentifier|Runtime Version|CDHash)=|^CodeDirectory /.test(line))
  record(`${kind} ${path.replace(root, '<rehearsal>')}`, [...lines, '', verify, staple, spctl].join('\n'))
  const team = /^TeamIdentifier=(.+)$/m.exec(dv.stderr)?.[1]
  if (!/^Authority=Developer ID Application: /m.test(dv.stderr) || !team || team === 'not set') throw new Error(`${path} is not Developer ID signed`)
  if (!spctl.includes('source=Notarized Developer ID')) throw new Error(`spctl did not accept ${path} as notarized`)
  return team
}

const plistVersion = () => sh('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(app, 'Contents/Info.plist')])

function serve(update) {
  const requests = []
  const server = createServer((req, res) => {
    requests.push(`${new Date().toISOString()} ${req.method} ${req.url}`)
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (req.url === `/${update.manifest}`) return res.end(readFileSync(join(update.dir, update.manifest)))
    if (req.url === `/${basename(update.zip)}`) {
      res.writeHead(200, {'Content-Type': 'application/zip', 'Content-Length': statSync(update.zip).size})
      void pipeline(createReadStream(update.zip), res).catch(() => {})
      return
    }
    res.writeHead(404).end()
  })
  return {server, requests}
}

async function launch(feed) {
  const barkever = await electron.launch({
    executablePath: join(app, 'Contents/MacOS/Barkever'),
    args: ['--use-mock-keychain'],
    env: {
      HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: join(root, 'tmp'),
      BARKPARK_URL: 'http://127.0.0.1:1', BARKEVER_USER_DATA: data, BARKEVER_TEST_AI_BIN: join(home, 'bin'),
      BARKEVER_TEST_AI_DIGESTS: fakeCliDigests(), BARKEVER_UPDATE_FEED: feed,
    },
  })
  const running = await barkever.evaluate(({app}) => ({version: app.getVersion(), executable: app.getPath('exe'), packaged: app.isPackaged, pid: process.pid, userData: app.getPath('userData')}))
  return {barkever, child: barkever.process(), running}
}

const menuLabels = (barkever) => barkever.evaluate(({Menu}) => Menu.getApplicationMenu().items[0].submenu.items.map((item) => `${item.label}${item.enabled ? '' : ' (disabled)'}`))

async function waitForMenu(barkever, want, seconds) {
  const until = Date.now() + seconds * 1000
  for (;;) {
    const labels = await menuLabels(barkever)
    if (labels.some((label) => label === want)) return labels
    if (labels.some((label) => /insecure|could not|failed|invalid|not match/i.test(label)) || Date.now() > until)
      throw new Error(`menu never showed "${want}": ${labels.join(' | ')}`)
    await sleep(1000)
  }
}

async function shoot(barkever, name) {
  const page = await barkever.firstWindow({timeout: 90_000}).catch(async (error) => {
    const windows = await barkever.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().map((win) => `${win.isVisible() ? 'shown' : 'hidden'} ${win.webContents.getURL()}`))
    throw new Error(`${error.message.split('\n')[0]}; windows: ${JSON.stringify(windows)}`)
  })
  await page.getByRole('heading', {name: 'Sign in'}).waitFor({timeout: 60_000})
  await page.screenshot({path: join(evidence, `${name}-window.png`)})
  const pid = await barkever.evaluate(({app}) => (app.showAboutPanel(), process.pid))
  let id
  for (let tries = 0; tries < 20 && !id; tries++) {
    await sleep(500)
    id = said('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))); const w = list.filter((w) => w.kCGWindowOwnerPID === ${pid} && w.kCGWindowLayer === 0 && w.kCGWindowBounds.Width < 600); w.length ? String(w[0].kCGWindowNumber) : ''`]).stdout.trim()
  }
  if (!id) throw new Error('no About panel window found')
  sh('screencapture', ['-x', '-o', `-l${id}`, join(evidence, `${name}-about.png`)])
  return `${name}-window.png, ${name}-about.png`
}

async function quit(barkever, child) {
  await barkever.close()
  if (child.exitCode === null) await once(child, 'exit')
  if (child.exitCode !== 0) throw new Error(`Barkever quit with exit ${child.exitCode}, signal ${child.signalCode}`)
}

let first
let second
let feedServer
try {
  mkdirSync(evidence)
  for (const dir of [home, join(home, 'bin'), join(root, 'tmp'), dirname(app)]) mkdirSync(dir, {recursive: true})
  const installed = artifact(installedDir)
  const update = artifact(updateDir)
  if (installed.release.version === update.release.version) throw new Error(`both artifacts are ${update.release.version}; the update must be newer`)
  if (said('pgrep', ['-f', 'Barkever.app/Contents/MacOS/Barkever']).stdout.trim()) throw new Error('another Barkever is running; quit it first')

  let team
  let requirement
  await step('both DMGs are Developer ID signed, stapled and notarized', () => {
    const teams = [installed, update].map(({dmg}) => signature(dmg, 'dmg'))
    team = teams[0]
    if (teams[1] !== team) throw new Error(`team ${teams[1]} differs from ${team}`)
    return `team ${team}: ${basename(installed.dmg)}, ${basename(update.dmg)}`
  })
  await step(`install ${installed.release.version} into a temp Applications folder`, () => {
    sh('hdiutil', ['attach', installed.dmg, '-nobrowse', '-readonly', '-mountpoint', mount])
    sh('ditto', [join(mount, 'Barkever.app'), app])
    sh('hdiutil', ['detach', mount])
    if (signature(app, 'app') !== team) throw new Error('installed app team differs')
    requirement = sh('codesign', ['-d', '-r-', app]).split('\n').find((line) => line.startsWith('designated => '))?.slice(14)
    if (!requirement) throw new Error('no designated requirement on the installed app')
    record('designated requirement of the installed app', requirement)
    return `${app.replace(root, '<rehearsal>')} is ${plistVersion()}`
  })

  const {server, requests} = serve(update)
  feedServer = server
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const feed = `http://127.0.0.1:${server.address().port}/${update.manifest}`

  await step(`launch ${installed.release.version} with the local feed`, async () => {
    first = await launch(feed)
    record('first launch', JSON.stringify({...first.running, executable: first.running.executable.replace(root, '<rehearsal>'), userData: first.running.userData.replace(root, '<rehearsal>')}, null, 2))
    if (first.running.version !== installed.release.version || !first.running.packaged) throw new Error(`running ${first.running.version}`)
    return `pid ${first.running.pid} reports ${first.running.version}`
  })
  await step('screenshot before', () => shoot(first.barkever, `before-${installed.release.version}`))
  await step(`the updater downloads, checks and stages ${update.release.version}`, async () => {
    const labels = await waitForMenu(first.barkever, `Restart to Update to ${update.release.version}…`, 240)
    record('app menu with the staged update', labels.join('\n'))
    return labels[1]
  })
  await step('quit, and Squirrel.Mac replaces the bundle', async () => {
    await quit(first.barkever, first.child)
    const until = Date.now() + 180_000
    while (plistVersion() !== update.release.version) {
      if (Date.now() > until) throw new Error(`bundle still ${plistVersion()} after 3 minutes`)
      await sleep(2000)
    }
    while (said('pgrep', ['-f', 'ShipIt']).stdout.trim() && Date.now() < until) await sleep(1000)
    return `${app.replace(root, '<rehearsal>')} is now ${plistVersion()}`
  })
  await step('the replaced bundle is still Developer ID signed and notarized', () => {
    if (signature(app, 'app') !== team) throw new Error('updated app team differs')
    record('updated app against the installed app\'s designated requirement', sh('codesign', ['--verify', '--deep', '--strict', '--verbose', `-R=${requirement}`, app]))
    return `team ${team}, satisfies the ${installed.release.version} designated requirement`
  })
  await step(`relaunch the replaced bundle`, async () => {
    second = await launch(feed)
    record('second launch', JSON.stringify({...second.running, executable: second.running.executable.replace(root, '<rehearsal>'), userData: second.running.userData.replace(root, '<rehearsal>')}, null, 2))
    if (second.running.version !== update.release.version) throw new Error(`running ${second.running.version}`)
    if (second.running.executable !== first.running.executable) throw new Error('relaunched from another path')
    return `pid ${second.running.pid} reports ${second.running.version} from the same path`
  })
  await step('the feed now says up to date', async () => {
    const labels = await waitForMenu(second.barkever, 'Barkever Is Up to Date (disabled)', 60)
    record('app menu after the update', labels.join('\n'))
    return 'Barkever Is Up to Date'
  })
  await step('screenshot after', () => shoot(second.barkever, `after-${update.release.version}`))
  await step('quit', async () => {
    await quit(second.barkever, second.child)
    return 'exit 0'
  })
  record('local feed requests', requests.join('\n'))
} catch (e) {
  rows.push(['failed', 'FAIL', '', e.message.split('\n')[0]])
} finally {
  for (const run of [first, second]) if (run?.child.exitCode === null) run.child.kill('SIGKILL')
  if (feedServer) {
    feedServer.closeAllConnections()
    feedServer.close()
  }
  if (mounted()) said('hdiutil', ['detach', mount, '-force'])
  said('launchctl', ['remove', SHIPIT])
  for (const dir of caches) if (!cachesBefore.includes(dir)) rmSync(dir, {recursive: true, force: true})
  if (!mounted()) rmSync(root, {recursive: true, force: true})
  const left = [mounted() && mount, existsSync(root) && root, ...caches.filter((dir) => !cachesBefore.includes(dir) && existsSync(dir)),
    said('pgrep', ['-f', 'barkever-update-rehearsal-.*Barkever']).stdout.trim() && 'a Barkever process'].filter(Boolean)
  rows.push(['clean up', left.length ? 'FAIL' : 'pass', '', left.length ? `left behind: ${left.join(', ')}` : 'install, profile, caches and ShipIt job gone'])
}

const table = ['| Step | Result | Time | Detail |', '|---|---|---|---|', ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')
if (existsSync(evidence)) writeFileSync(join(evidence, 'evidence.md'), `${table}\n\n${log.join('\n')}`)
console.log(table)
console.log(`\nEvidence: ${evidence}`)
if (rows.some((r) => r[1] === 'FAIL')) process.exitCode = 1
