#!/usr/bin/env node
import {_electron as electron} from '@playwright/test'
import {spawnSync} from 'node:child_process'
import {constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {failedRequests} from './failed-requests.mjs'
import {assessApp, sha256, verifyApp, verifyDmg, verifyUnsignedDmg} from './signature.mjs'

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || !['--ad-hoc', '--release'].includes(args[0]))) throw new Error('Usage: node mac/scripts/rehearse.mjs [--ad-hoc|--release]')

const MAC = fileURLToPath(new URL('..', import.meta.url))
const {version} = JSON.parse(readFileSync(join(MAC, 'package.json'), 'utf8'))
const name = `Barkever-${version}-${process.arch}.dmg`
const dmg = join(MAC, 'dist', name)
const shot = join(MAC, 'dist', 'rehearsal.png')
const home = mkdtempSync('/tmp/barkever-rehearsal-')
const image = join(home, name)
const mount = join(home, 'mount')
const app = join(home, 'Applications', 'Barkever.app')
const rows = []

const said = (cmd, args) => spawnSync(cmd, args, {encoding: 'utf8'})
const sh = (cmd, args) => {
  const r = said(cmd, args)
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} failed: ${(r.stderr + r.stdout).trim()}`)
  return r.stdout + r.stderr
}
const mounted = () => said('hdiutil', ['info']).stdout.includes(mount)
const step = async (name, fn) => {
  const started = Date.now()
  const detail = await fn()
  rows.push([name, 'pass', `${Date.now() - started} ms`, detail])
}

let barkever
let child
try {
  if (!existsSync(dmg)) throw new Error(`no DMG at ${dmg}; run node mac/scripts/build.mjs first`)
  const record = `${dmg}.signing.json`
  if (!existsSync(record)) throw new Error(`no signing record at ${record}; run node mac/scripts/build.mjs first`)
  const {identity, sha256: digest} = JSON.parse(readFileSync(record, 'utf8'))
  const adHoc = identity === '-'
  if (!adHoc && (typeof identity !== 'string' || !/^[0-9A-F]{40}$/.test(identity))) throw new Error('invalid signing identity in the build record')
  if (args[0] === '--release' && adHoc) throw new Error('expected a Developer ID build')
  if (args[0] === '--ad-hoc' && !adHoc) throw new Error('expected an ad hoc build')
  copyFileSync(dmg, image, constants.COPYFILE_FICLONE)
  if (adHoc) {
    if (digest !== await sha256(image)) throw new Error('ad hoc DMG does not match the build')
    verifyUnsignedDmg(image)
  } else {
    await step('DMG signature, stapler validate and spctl --assess', () => verifyDmg(image, identity))
  }
  await step('mount DMG', () => (sh('hdiutil', ['attach', image, '-nobrowse', '-readonly', '-mountpoint', mount]), dmg))
  await step('copy to Applications', () => {
    mkdirSync(join(home, 'Applications'))
    sh('ditto', [join(mount, 'Barkever.app'), app])
    sh('hdiutil', ['detach', mount])
    return app
  })
  await step('app signature, codesign --verify --deep --strict and hardened runtime', () => verifyApp(app, identity))
  if (!adHoc) await step('spctl --assess --type execute', () => assessApp(app))
  await step('launch', async () => {
    barkever = await electron.launch({
      executablePath: join(app, 'Contents/MacOS/Barkever'),
      args: ['--use-mock-keychain'],
      env: {HOME: process.env.HOME, USER: process.env.USER, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: '/tmp/', BARKEVER_USER_DATA: join(home, 'data'), BARKEVER_TEST_AI_BIN: ''},
    })
    child = barkever.process()
    return `pid ${child.pid}`
  })
  await step('window loads the app', async () => {
    const page = await barkever.firstWindow()
    await page.getByRole('heading', {name: 'Sign in'}).waitFor({timeout: 30_000})
    const worker = await page
      .evaluate(() =>
        Promise.race([navigator.serviceWorker.ready.then((r) => r.active.scriptURL), new Promise((_, no) => setTimeout(() => no(new Error('no service worker within 15 s: the client never ran')), 15_000))]),
      )
      .catch((e) => e)
    const broken = failedRequests(await page.evaluate(() => [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].map(({name, responseStatus}) => ({name, responseStatus}))))
    if (broken.length) throw new Error(`requests failed: ${broken.join(', ')}`)
    if (worker instanceof Error) throw worker
    await page.screenshot({path: shot})
    return `${await page.title()} at ${page.url()}, hydrated, service worker ${new URL(worker).pathname}`
  })
  await step('quit', async () => {
    await barkever.close()
    if (child.exitCode !== 0) throw new Error(`Barkever quit with exit ${child.exitCode}, signal ${child.signalCode}`)
    return 'exit 0'
  })
} catch (e) {
  rows.push(['failed', 'FAIL', '', e.message.split('\n')[0]])
} finally {
  if (child?.exitCode === null) child.kill('SIGKILL')
  if (mounted()) said('hdiutil', ['detach', mount, '-force'])
  if (!mounted()) rmSync(home, {recursive: true, force: true})
  const left = [mounted() && mount, existsSync(home) && home].filter(Boolean)
  rows.push(['clean up', left.length ? 'FAIL' : 'pass', '', left.length ? `left behind: ${left.join(', ')}` : 'temp folder gone, DMG detached'])
}

console.log('| Step | Result | Time | Detail |\n|---|---|---|---|')
for (const row of rows) console.log(`| ${row.join(' | ')} |`)
if (rows.some((r) => r[1] === 'FAIL')) process.exitCode = 1
else console.log(`\nScreenshot: ${shot}`)
