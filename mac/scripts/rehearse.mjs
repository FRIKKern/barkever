#!/usr/bin/env node
import {_electron as electron} from '@playwright/test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fakeBin} from '../src/ai/fakes.ts'
import {NONE} from '../src/ai/first-answer.ts'
import {failedRequests} from './failed-requests.mjs'
import {signedBy} from './signature.mjs'

const MAC = fileURLToPath(new URL('..', import.meta.url))
const {version} = JSON.parse(readFileSync(join(MAC, 'package.json'), 'utf8'))
const dmg = join(MAC, 'dist', `Barkever-${version}-${process.arch}.dmg`)
const shot = join(MAC, 'dist', 'rehearsal.png')
const root = mkdtempSync('/tmp/barkever-rehearsal-')
const home = join(root, 'home')
const mount = join(root, 'mount')
const app = join(root, 'Applications', 'Barkever.app')
const data = join(home, 'Library', 'Application Support', 'Barkever')
const bin = join(home, '.local', 'bin')
const tmp = join(root, 'tmp')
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
  await step('mount DMG', () => (sh('hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-mountpoint', mount]), dmg))
  await step('copy to Applications', () => {
    mkdirSync(dirname(app))
    sh('ditto', [join(mount, 'Barkever.app'), app])
    sh('hdiutil', ['detach', mount])
    return app
  })
  const signer = signedBy(sh('codesign', ['-dv', '--verbose=2', app]))
  await step('codesign --verify --deep --strict', () => (sh('codesign', ['--verify', '--deep', '--strict', app]), signer.label))
  await step('hardened runtime flag', () => {
    if (!signer.runtime) throw new Error('the runtime flag is not set')
    return 'flags include runtime'
  })
  if (signer.developerId) {
    await step('spctl --assess --type execute', () => {
      const said = sh('spctl', ['--assess', '--type', 'execute', '--verbose', app])
      if (!said.includes('source=Notarized Developer ID')) throw new Error(`spctl did not see a notarized Developer ID: ${said.trim()}`)
      return 'accepted, source=Notarized Developer ID'
    })
    await step('xcrun stapler validate', () => sh('xcrun', ['stapler', 'validate', app]).trim().split('\n').pop())
  }
  await step('launch with an empty home and Finder PATH', async () => {
    mkdirSync(home)
    mkdirSync(tmp)
    assert.deepEqual(readdirSync(home), [])
    barkever = await electron.launch({
      executablePath: join(app, 'Contents/MacOS/Barkever'),
      args: ['--use-mock-keychain'],
      env: {
        HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmp,
        BARKPARK_URL: 'http://127.0.0.1:1', BARKEVER_USER_DATA: data, BARKEVER_TEST_AI_BIN: bin,
      },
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
  await step('fresh profile and mock keychain', async () => {
    const opened = await barkever.evaluate(({app, safeStorage}, file) => {
      const sealed = process.getBuiltinModule('node:fs').readFileSync(file)
      const vault = JSON.parse(safeStorage.decryptString(sealed))
      return app.getPath('userData') === process.env.BARKEVER_USER_DATA && typeof vault.secret === 'string' && vault.secret.length >= 32 && !vault.session
    }, join(data, 'vault.bin'))
    assert.equal(opened, true)
    assert.ok(Number(readFileSync(join(data, 'port'), 'utf8')) > 1024)
    return 'profile, local port and encrypted vault created'
  })
  await step('Ask with each synthetic CLI login', async () => {
    const page = await barkever.firstWindow()
    const request = {question: 'What happened to the carousel?', notes: [{id: 'synthetic-note', title: 'Synthetic note', text: 'The carousel was replaced.'}]}
    const ask = () => page.evaluate((req) => window.barkever.ask(req), request)
    assert.deepEqual(await ask(), {error: NONE})

    const fake = fakeBin({claude: 'login'}, {dir: bin, home})
    symlinkSync(process.execPath, join(bin, 'node'))
    const codexLogin = join(home, '.codex', 'auth.json')
    const claudeLogin = join(home, '.claude', '.credentials.json')
    const login = (file) => {
      mkdirSync(dirname(file), {recursive: true})
      writeFileSync(file, '{"auth_mode":"synthetic"}')
    }
    const citation = [{id: 'synthetic-note', quote: request.notes[0].text}]
    login(codexLogin)
    const codex = await ask()
    assert.equal(codex.provider, 'codex', codex.error)
    assert.deepEqual(codex.citations, citation)
    login(claudeLogin)
    const claude = await ask()
    assert.equal(claude.provider, 'claude', claude.error)
    assert.deepEqual(claude.citations, citation)
    const calls = fake.calls()
    assert.deepEqual(calls.map((call) => call.cli), ['claude', 'codex', 'claude'])
    assert.equal(calls[2].home, home)
    assert.deepEqual(calls[1].links, ['.codex/auth.json'])
    assert.equal(calls[1].home === home, false)
    return 'both providers cited the synthetic note'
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
  if (!mounted()) rmSync(root, {recursive: true, force: true})
  const left = [mounted() && mount, existsSync(root) && root].filter(Boolean)
  rows.push(['clean up', left.length ? 'FAIL' : 'pass', '', left.length ? `left behind: ${left.join(', ')}` : 'temp folder gone, DMG detached'])
}

console.log('| Step | Result | Time | Detail |\n|---|---|---|---|')
for (const row of rows) console.log(`| ${row.join(' | ')} |`)
if (rows.some((r) => r[1] === 'FAIL')) process.exitCode = 1
else console.log(`\nScreenshot: ${shot}`)
