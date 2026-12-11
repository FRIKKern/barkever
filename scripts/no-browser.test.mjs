import {strict as assert} from 'node:assert'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {assertBrowserAllowed, NO_BROWSER_MESSAGE} from './no-browser.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'barkever-no-browser-'))
after(() => rmSync(temp, {recursive: true, force: true}))

const markedHome = () => {
  const home = mkdtempSync(join(temp, 'home-'))
  mkdirSync(join(home, '.config', 'fleet'), {recursive: true})
  writeFileSync(join(home, '.config', 'fleet', 'no-browser'), '')
  return home
}

test('a marked machine refuses with FLEET_NO_BROWSER and points to mac-run.sh on the Mac mini', () => {
  const marker = join(markedHome(), '.config', 'fleet', 'no-browser')
  assert.throws(() => assertBrowserAllowed(marker), (e) => e.code === 'FLEET_NO_BROWSER' && e.message === NO_BROWSER_MESSAGE)
  assert.match(NO_BROWSER_MESSAGE, /mac-run\.sh mac-mini/)
})

test('an unmarked machine passes the guard', () => {
  assert.equal(assertBrowserAllowed(join(temp, 'no-marker-here')), undefined)
})

test('the release rehearsal stops on a marked home before it makes a folder, mounts or launches anything', () => {
  const r = spawnSync(process.execPath, [join(root, 'mac/scripts/rehearse.mjs')], {encoding: 'utf8', env: {HOME: markedHome(), PATH: process.env.PATH}})
  assert.notEqual(r.status, 0)
  assert.equal(r.stdout, '')
  assert.ok(r.stderr.includes(NO_BROWSER_MESSAGE), r.stderr)
  assert.match(r.stderr, /FLEET_NO_BROWSER/)
})

test('the Playwright CLI refuses a marked home while it loads the config, before a run or web server', () => {
  const cli = join(root, 'mac/node_modules/@playwright/test/cli.js')
  const r = spawnSync(process.execPath, [cli, 'test', '--list', '-c', 'e2e/offline-relaunch.config.ts'], {cwd: join(root, 'mac'), encoding: 'utf8', env: {HOME: markedHome(), PATH: process.env.PATH, TMPDIR: temp}})
  assert.notEqual(r.status, 0)
  assert.ok((r.stdout + r.stderr).includes(NO_BROWSER_MESSAGE), r.stdout + r.stderr)
})

const LAUNCH = /\b(chromium|firefox|webkit|electron|puppeteer)\.launch\(|launchPersistentContext\(|spawn\(ELECTRON\b|'screencapture'|'simctl'|\{defineConfig\} from '@playwright\/test'/

test('every Playwright config and every file that starts a browser, Electron window or screen capture calls the guard', () => {
  const files = execFileSync('git', ['ls-files', 'app', 'mac', 'scripts'], {cwd: root, encoding: 'utf8'}).split('\n')
    .filter((file) => /\.(m?js|ts)$/.test(file) && !/\.test\.[a-z]+$/.test(file))
  const launchers = files.filter((file) => LAUNCH.test(readFileSync(join(root, file), 'utf8')))
  for (const known of ['app/e2e/playwright.config.ts', 'app/e2e/j10/playwright.config.ts', 'mac/e2e/playwright.config.ts', 'mac/e2e/offline-relaunch.config.ts', 'mac/e2e/launch.ts', 'mac/scripts/rehearse.mjs', 'mac/scripts/rehearse-update.mjs'])
    assert.ok(launchers.includes(known), `${known} is no longer seen as a launcher`)
  assert.deepEqual(launchers.filter((file) => !readFileSync(join(root, file), 'utf8').includes('assertBrowserAllowed()')), [])
})
