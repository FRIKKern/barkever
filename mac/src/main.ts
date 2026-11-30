import {app, BrowserWindow, dialog, ipcMain, safeStorage, screen, shell, utilityProcess, type UtilityProcess} from 'electron'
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
import {openVault} from './vault.ts'
import {MIN_SIZE, saveBounds, savedBounds} from './window-bounds.ts'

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

const web = (url: string) => /^https?:/.test(url)

function open(origin: string, boundsFile: string) {
  const place = savedBounds(boundsFile, (b) => screen.getDisplayMatching(b).workArea)
  const win = new BrowserWindow({...place, ...MIN_SIZE, title: 'Barkever', show: false, webPreferences: {preload: PRELOAD}})
  win.once('ready-to-show', () => win.show())
  win.on('close', () => saveBounds(boundsFile, win.getBounds()))
  win.webContents.setWindowOpenHandler(({url}) => (web(url) && void shell.openExternal(url), {action: 'deny'}))
  win.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin === origin) return
    e.preventDefault()
    if (web(url)) void shell.openExternal(url)
  })
  void win.loadURL(origin)
}

async function start() {
  await app.whenReady()
  installMenu()
  const data = app.getPath('userData')
  const home = app.getPath('home')
  const vault = openVault(join(data, 'vault.bin'), safeStorage)
  const port = await installPort(join(data, 'port'))
  const origin = `http://${HOST}:${port}`
  const server = await startServer(port, serverEnv(process.env, vault.secret, knownPath(home)))
  app.on('will-quit', () => server.kill())
  const shellPath = loginShellPath()
  void shellPath.then((path) => path && server.postMessage({path: mergePath(path, knownPath(home))}))
  let tools = knownPath(home)
  void shellPath.then((path) => (tools = mergePath(tools, path)))
  const spend = budget(join(data, 'ai-budget.json'), DAILY_TOKENS)
  const power = aiSwitch(join(data, 'ai-switch.json'))
  ipcMain.handle('barkever:ai', switchHandler(origin, power))
  const ai = () => ({providers: installed(tools), budget: spend, env: childEnv(process.env, tools)})
  ipcMain.handle('barkever:ask', askHandler(origin, power, ai))
  ipcMain.handle('barkever:edit', editHandler(origin, power, ai))
  await keepSession(origin, vault)
  const boundsFile = join(data, 'window.json')
  open(origin, boundsFile)
  app.on('activate', () => BrowserWindow.getAllWindows().length || open(origin, boundsFile))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus())
  app.on('window-all-closed', () => process.platform === 'darwin' || app.quit())
  start().catch((e: Error) => {
    dialog.showErrorBox('Barkever could not start', e.message)
    app.exit(1)
  })
}
