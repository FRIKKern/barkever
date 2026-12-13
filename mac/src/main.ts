import {app, autoUpdater, BrowserWindow, dialog, ipcMain, safeStorage, shell, utilityProcess, type UtilityProcess} from 'electron'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {budget, DAILY_TOKENS} from './ai/budget.ts'
import {childEnv} from './ai/provider.ts'
import {askHandler, editHandler, installed, switchHandler} from './ai/serve.ts'
import {aiSwitch} from './ai/switch.ts'
import {installMenu} from './menu.ts'
import {HOST, installPort} from './port.ts'
import {serverEnv} from './server-env.ts'
import {keepSession} from './keep-session.ts'
import {knownPath, loginShellPath, mergePath} from './shell-path.ts'
import {hasDeveloperSignature, squirrelInstaller} from './update-install.ts'
import {createUpdater} from './updater.ts'
import {openVault} from './vault.ts'

const DIST = fileURLToPath(new URL('../../app/dist', import.meta.url))
const SERVER = fileURLToPath(new URL('./server.ts', import.meta.url))
const PRELOAD = fileURLToPath(new URL('./preload.cjs', import.meta.url))

if (process.env.BARKEVER_USER_DATA) app.setPath('userData', process.env.BARKEVER_USER_DATA)

function startServer(port: number, env: Record<string, string>): Promise<UtilityProcess> {
  const child = utilityProcess.fork(SERVER, [String(port), DIST], {env, serviceName: 'Barkever server', stdio: 'inherit'})
  return new Promise((done, fail) => {
    child.once('message', (m: {ready?: string; error?: string}) => (m.ready ? done(child) : fail(new Error(m.error))))
    child.once('exit', (code) => fail(new Error(`the server stopped (exit ${code})`)))
  })
}

const web = (url: string) => /^(https?|mailto):/.test(url)

function open(origin: string) {
  const win = new BrowserWindow({width: 1280, height: 820, minWidth: 640, minHeight: 480, title: 'Barkever', show: false, webPreferences: {preload: PRELOAD}})
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({url}) => (web(url) && void shell.openExternal(url), {action: 'deny'}))
  win.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin === origin) return
    e.preventDefault()
    if (web(url)) void shell.openExternal(url)
  })
  void win.loadURL(origin)
  return win
}

async function start() {
  if (process.env.BARKEVER_E2E === '1' || process.env.BARKEVER_TEST_AI_BIN !== undefined)
    (await import('./ai/model-test-network.cjs')).allowTestBarkpark(process.env.BARKPARK_URL ?? '')
  await app.whenReady()
  const data = app.getPath('userData')
  const path = knownPath()
  const vault = openVault(join(data, 'vault.bin'), safeStorage)
  const port = await installPort(join(data, 'port'))
  const origin = `http://${HOST}:${port}`
  const server = await startServer(port, serverEnv(process.env, vault.secret, path, data))
  app.on('will-quit', () => server.kill())
  const shellPath = loginShellPath()
  void shellPath.then((resolved) => resolved && server.postMessage({path: mergePath(resolved, path)}))
  let tools = path
  void shellPath.then((path) => (tools = mergePath(tools, path)))
  const spend = budget(join(data, 'ai-budget.json'), DAILY_TOKENS)
  const power = aiSwitch(join(data, 'ai-switch.json'))
  ipcMain.handle('barkever:ai', switchHandler(origin, power))
  const ai = () => ({providers: installed(tools, process.env), budget: spend, env: childEnv(process.env, tools)})
  ipcMain.handle('barkever:ask', askHandler(origin, power, ai))
  ipcMain.handle('barkever:edit', editHandler(origin, power, ai))
  const feedOverride = process.env.BARKEVER_UPDATE_FEED
  const testMode = Boolean(process.env.BARKEVER_E2E || process.env.NODE_ENV === 'test' || app.commandLine.hasSwitch('use-mock-keychain'))
  const signed = !feedOverride && process.platform === 'darwin' && app.isPackaged && !testMode && hasDeveloperSignature(app.getPath('exe'))
  await keepSession(origin, vault)
  const updates = createUpdater({
    platform: process.platform,
    packaged: app.isPackaged,
    signed: await signed,
    testMode,
    version: app.getVersion(),
    feed: `https://github.com/FRIKKern/barkever/releases/latest/download/update-${process.arch}.json`,
    feedOverride,
    temp: app.getPath('temp'),
    installer: squirrelInstaller(autoUpdater),
    report: () => installMenu(() => open(origin), updates),
  })
  installMenu(() => open(origin), updates)
  open(origin)
  if (updates.state.status === 'idle') setTimeout(() => {
    if (updates.state.status === 'idle') void updates.check()
  }, feedOverride ? 0 : 15_000).unref()
  app.on('activate', () => BrowserWindow.getAllWindows().length || open(origin))
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return open(origin)
    if (win.isMinimized()) win.restore()
    win.focus()
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('window-all-closed', () => process.platform === 'darwin' || app.quit())
  start().catch((e: Error) => {
    dialog.showErrorBox('Barkever could not start', e.message)
    app.exit(1)
  })
}
