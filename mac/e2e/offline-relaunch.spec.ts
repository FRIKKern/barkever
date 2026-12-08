import {chromium, expect, test, type Browser, type Page} from '@playwright/test'
import {execFileSync, spawn, type ChildProcess} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {dropProfiles, profile} from './profiles.ts'

const HOST = '127.0.0.1'
const MAC = fileURLToPath(new URL('..', import.meta.url))
const ELECTRON = createRequire(import.meta.url)('electron') as string
const EMAIL = 'offline@example.invalid'
const INBOX = {_id: 'fixture-inbox', _type: 'notebook', _rev: 'inbox-rev', name: 'Inbox'}
const SEED = {_id: 'fixture-note', _type: 'note', _rev: 'note-rev', title: 'Harbor survey', notebook: {_ref: INBOX._id}}
const EDITED = 'Harbor survey revised offline'
const NEW = 'Tide table for tomorrow'
const BODY = 'Check the tide before leaving.'
const DATASET = 'e2e-0'
const API = `/w/barkever-test/p/default/v1`
const rows = (page: Page) => page.getByTestId('note-row')
const row = (page: Page, title: string) => rows(page).filter({has: page.getByText(title, {exact: true})})
const sync = (page: Page) => page.getByTestId('sync-status')
const title = (page: Page) => page.getByTestId('title')

async function fixture() {
  const unexpected: string[] = []
  let connected = true
  const server = createServer((req, res) => {
    if (!connected) return res.writeHead(503).end()
    const path = `${req.method} ${req.url!.split('?')[0]}`
    const json = (body: unknown) => res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(body))
    switch (path) {
      case 'POST /v1/auth/login':
        return json({token: 'local-fixture-session', user: {email: EMAIL}})
      case 'HEAD /w/barkever/p/default/v1/data/query/production/note':
        return res.writeHead(403).end()
      case 'GET /v1/auth/me':
        return json({email: EMAIL})
      case `GET ${API}/prefs/${DATASET}/barkever.shortcuts`:
      case `GET ${API}/prefs/${DATASET}/barkever.recents`:
        return json({value: null})
      case `GET ${API}/data/listen/${DATASET}`:
        return res.writeHead(200, {'content-type': 'text/event-stream'}).write('event: welcome\ndata: {}\n\n')
      case `GET ${API}/data/query/${DATASET}/note`:
        return json({result: {documents: [SEED], hasMore: false, total: 1}})
      case `GET ${API}/data/query/${DATASET}/notebook`:
        return json({result: {documents: [INBOX], hasMore: false, total: 1}})
      case 'GET /v1/embed/canvas':
        return res.writeHead(503).end()
      default:
        unexpected.push(path)
        return res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, HOST, resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP listener')
  return {
    url: `http://${HOST}:${address.port}`,
    unexpected,
    disconnect() {
      connected = false
      server.closeAllConnections()
    },
    close() {
      const closed = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
      server.closeAllConnections()
      return closed
    },
  }
}

function groupMembers(group: number) {
  return execFileSync('ps', ['-axo', 'pid=,pgid='], {encoding: 'utf8'}).trim().split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .flatMap(([pid, pgid]) => pgid === group ? [pid] : [])
}

async function quitApp(child: ChildProcess, inspector: string) {
  const signal = AbortSignal.timeout(6_000)
  const socket = new WebSocket(inspector)
  try {
    const disconnected = [once(socket, 'close', {signal}), once(socket, 'error', {signal})]
    const [connection] = await Promise.race([once(socket, 'open', {signal}), ...disconnected])
    if (connection.type === 'open' && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({id: 1, method: 'Runtime.evaluate', params: {expression: "require('electron').app.quit()", includeCommandLineAPI: true}}))
      await Promise.race([once(socket, 'message', {signal}), ...disconnected])
    }
  } finally {
    socket.close()
  }
  if (child.exitCode === null && child.signalCode === null) await once(child, 'exit', {signal})
}

async function withApp(home: string, upstream: string, use: (page: Page) => Promise<void>) {
  const child = spawn(ELECTRON, [MAC, '--use-mock-keychain', '--inspect=127.0.0.1:0', '--remote-debugging-port=0', '--disable-background-networking'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: '/usr/bin:/bin',
      SHELL: '/bin/sh',
      BARKEVER_USER_DATA: join(home, 'profile'),
      BARKEVER_E2E: '1',
      BARKEVER_TEST_AI_BIN: '',
      BARKPARK_URL: upstream,
      BARKPARK_WORKSPACE: 'barkever-test',
      BARKPARK_PROJECT: 'default',
      BARKPARK_DATASET: DATASET,
    },
  })
  const group = child.pid!
  const stop = () => {
    if (!group) return
    try {
      process.kill(-group, 'SIGKILL')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }
  const termination = ['exit', 'SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const
  for (const event of termination) process.once(event, stop)
  let inspector: string | undefined
  let devTools: string | undefined
  let stderrTail = ''
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    const stderr = stderrTail + chunk
    inspector ??= /^Debugger listening on (ws:\/\/127\.0\.0\.1:\S+)\r?\n/m.exec(stderr)?.[1]
    devTools ??= /^DevTools listening on (ws:\/\/127\.0\.0\.1:\S+)\r?\n/m.exec(stderr)?.[1]
    stderrTail = stderr.slice(-32_768)
  })
  const exited = once(child, 'close')
  let browser: Browser | undefined
  let failed = false
  try {
    if (!group) await exited
    await expect.poll(async () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Electron exited before DevTools was ready (${child.exitCode ?? child.signalCode})`)
      }
      if (!devTools) return false
      const response = await fetch(`http://${new URL(devTools).host}/json/list`, {signal: AbortSignal.timeout(2_000)})
      const tabs = (await response.json()) as {type: string; url: string}[]
      return tabs.some((tab) => tab.type === 'page' && tab.url.startsWith(`http://${HOST}:`))
    }, {message: 'The Electron window loads from its loopback server', timeout: 25_000}).toBe(true)
    browser = await chromium.connectOverCDP(devTools!, {timeout: 10_000})
    const page = browser.contexts()[0]!.pages()[0]!
    page.setDefaultTimeout(8_000)
    await use(page)
  } catch (error) {
    failed = true
    throw error
  } finally {
    await (browser?.close() ?? Promise.resolve())
      .finally(async () => {
        if (inspector && child.exitCode === null && child.signalCode === null) await quitApp(child, inspector)
        expect(child.exitCode, 'Electron exited cleanly').toBe(0)
        await expect.poll(() => groupMembers(group), {message: 'Electron and its helpers exited', timeout: 5_000}).toEqual([])
      })
      .finally(async () => {
        for (const event of termination) process.off(event, stop)
        if (group && groupMembers(group).length) stop()
        await exited
      })
      .catch((error) => {
        if (!failed) throw error
      })
  }
}

test('J09 Mac saves offline notes across a full quit and relaunch', async () => {
  test.skip(process.platform !== 'darwin', 'Requires macOS Electron')
  const home = profile()
  try {
    const backend = await fixture()
    try {
      let origin: string
      await test.step('Sign in with a fresh profile and save two notes offline', async () => {
        await withApp(home, backend.url, async (page) => {
          await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/sign-in/, {timeout: 20_000})
          await page.waitForLoadState('networkidle', {timeout: 20_000})
          origin = new URL(page.url()).origin
          const signIn = page.getByRole('button', {name: 'Sign in'})
          await expect(signIn).toBeEnabled()
          await page.getByLabel('Email').fill(EMAIL)
          await page.getByLabel('Password').fill('synthetic-password')
          await signIn.click()
          await expect(page).toHaveURL(new URL('/', origin).href, {timeout: 20_000})
          await expect(row(page, SEED.title)).toBeVisible({timeout: 20_000})
          await expect(rows(page)).toHaveCount(1)
          await expect(sync(page)).toHaveText('Synced')
          const newNote = page.getByTestId('new-note')
          await expect(newNote).toBeEnabled()
          await expect.poll(() => page.evaluate(async () => !!navigator.serviceWorker.controller && !!(await caches.match('/'))), {timeout: 20_000}).toBe(true)

          backend.disconnect()
          await expect(sync(page)).toHaveText('Can’t reach Barkpark')
          await row(page, SEED.title).click()
          await title(page).fill(EDITED)
          await expect(page.getByTestId('save-status')).toHaveText('Saved on this device')

          await newNote.click()
          await expect(title(page)).toBeFocused()
          await expect(title(page)).toHaveValue('')
          await title(page).fill(NEW)
          await title(page).press('Enter')
          await page.getByTestId('held').fill(BODY)
          await page.getByTestId('side-all').click()
          await row(page, NEW).click()
          await expect(page.getByTestId('body')).toContainText(BODY)
          await expect(sync(page)).toHaveText('Can’t reach Barkpark · 2 to sync')
        })
      })

      await test.step('Relaunch with Barkpark offline and recover both local changes', async () => {
        await withApp(home, backend.url, async (page) => {
          await expect(rows(page)).toHaveCount(2, {timeout: 20_000})
          expect(new URL(page.url()).origin).toBe(origin)
          await expect(sync(page)).toHaveText('Can’t reach Barkpark · 2 to sync', {timeout: 20_000})
          await row(page, EDITED).click()
          await expect(title(page)).toHaveValue(EDITED)
          await row(page, NEW).click()
          await expect(title(page)).toHaveValue(NEW)
          await expect(page.getByTestId('body')).toContainText(BODY)
        })
      })
      expect(backend.unexpected, 'Only fixture routes were used').toEqual([])
    } finally {
      await backend.close()
    }
  } finally {
    dropProfiles()
    expect(existsSync(home), 'Temporary profile removed').toBe(false)
  }
})
