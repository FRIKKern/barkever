import {BrowserWindow, Menu} from 'electron'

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

export function installMenu(open: () => BrowserWindow) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {role: 'appMenu'},
      {label: 'File', submenu: [{id: 'new-note', label: 'New Note', accelerator: 'CmdOrCtrl+N', click: () => newNote(open)}, {type: 'separator'}, {role: 'close'}]},
      {role: 'editMenu'},
      {role: 'viewMenu'},
      {role: 'windowMenu'},
    ]),
  )
}
