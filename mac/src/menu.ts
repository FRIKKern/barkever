import {BrowserWindow, Menu} from 'electron'
import type {createUpdater, UpdateState} from './updater.ts'

const PRESS_NEW = `dispatchEvent(new KeyboardEvent('keydown', {key: 'n', metaKey: true, bubbles: true, cancelable: true}))`

export function newNote(open: () => BrowserWindow) {
  const focused = BrowserWindow.getFocusedWindow()
  const win = focused ?? BrowserWindow.getAllWindows()[0]
  if (win) {
    if (!focused) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
    return void win.webContents.executeJavaScript(PRESS_NEW)
  }
  const opened = open()
  opened.webContents.once('did-finish-load', () => void opened.webContents.executeJavaScript(PRESS_NEW))
}

const updateErrors: Record<Extract<UpdateState, {status: 'error'}>['reason'], string> = {
  version: 'Barkever’s version is invalid',
  'version-format': 'This version format prevents automatic updates. Install the DMG manually.',
  transport: 'Update address is insecure or invalid',
  feed: 'Could not reach the update feed',
  manifest: 'The update feed is invalid',
  download: 'Could not download the update',
  integrity: 'The download failed its integrity check',
  transfer: 'Could not transfer the update to the installer',
  installer: 'Could not prepare or install the update',
  'restart-required': 'Update timed out. Quit and reopen Barkever to try again.',
}

export function installMenu(open: () => BrowserWindow, updates: ReturnType<typeof createUpdater>) {
  const state = updates.state
  const ready = state.status === 'ready'
  const label = ready ? `Restart to Update to ${state.version}…` : 'Check for Updates…'
  const status = state.status === 'error' ? updateErrors[state.reason] : {
    disabled: 'Updates Unavailable',
    checking: 'Checking for Updates…',
    current: 'Barkever Is Up to Date',
    installing: 'Installing Update…',
    idle: '',
    ready: '',
  }[state.status]
  const enabled = state.status !== 'disabled' && state.status !== 'checking' && state.status !== 'installing' &&
    !(state.status === 'error' && state.reason === 'restart-required')
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {role: 'appMenu', submenu: [
        {role: 'about'},
        {label, enabled, click: () => ready ? updates.install() : void updates.check()},
        ...(status ? [{label: status, enabled: false}] : []),
        {type: 'separator'}, {role: 'services'},
        {type: 'separator'}, {role: 'hide'}, {role: 'hideOthers'}, {role: 'unhide'},
        {type: 'separator'}, {role: 'quit'},
      ]},
      {label: 'File', submenu: [{id: 'new-note', label: 'New Note', accelerator: 'CmdOrCtrl+N', click: () => newNote(open)}, {type: 'separator'}, {role: 'close'}]},
      {role: 'editMenu'},
      {role: 'viewMenu'},
      {role: 'windowMenu'},
    ]),
  )
}
