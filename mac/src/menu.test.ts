import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {registerHooks} from 'node:module'
import {before, test} from 'node:test'
import type {BrowserWindow as ElectronWindow, MenuItemConstructorOptions} from 'electron'
import type {UpdateState} from './updater.ts'

export const BrowserWindow = {
  getFocusedWindow: (): ElectronWindow | null => null,
  getAllWindows: (): ElectronWindow[] => [],
}

export const Menu = {
  buildFromTemplate: (template: MenuItemConstructorOptions[]) => template,
  setApplicationMenu: (_template: MenuItemConstructorOptions[]) => {},
}

let newNote: typeof import('./menu.ts').newNote
let installMenu: typeof import('./menu.ts').installMenu

before(async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron') return {url: import.meta.url, shortCircuit: true}
      return next(specifier, context)
    },
  })
  try {
    const menu = await import('./menu.ts')
    newNote = menu.newNote
    installMenu = menu.installMenu
  } finally {
    hooks.deregister()
  }
})

function fakeWindow(minimized = false) {
  const calls: string[] = []
  const webContents = Object.assign(new EventEmitter(), {
    executeJavaScript(script: string) {
      assert.match(script, /KeyboardEvent\('keydown', \{key: 'n', metaKey: true,/)
      calls.push('New Note')
    },
  })
  const win = {
    isMinimized: () => minimized,
    restore: () => calls.push('restore'),
    focus: () => calls.push('focus'),
    webContents,
  }
  return {win: win as unknown as ElectronWindow, webContents, calls}
}

test('New Note restores and focuses the minimized window without opening a second window', (t) => {
  const {win, calls} = fakeWindow(true)
  t.mock.method(BrowserWindow, 'getAllWindows', () => [win])
  const open = t.mock.fn(() => fakeWindow().win)

  newNote(open)

  assert.equal(open.mock.callCount(), 0, 'an existing minimized window should be reused')
  assert.deepEqual(calls, ['restore', 'focus', 'New Note'])
})

test('New Note focuses an unfocused visible window without restoring it', (t) => {
  const {win, calls} = fakeWindow()
  t.mock.method(BrowserWindow, 'getAllWindows', () => [win])
  const open = t.mock.fn(() => fakeWindow().win)

  newNote(open)

  assert.equal(open.mock.callCount(), 0)
  assert.deepEqual(calls, ['focus', 'New Note'])
})

test('New Note uses the focused window even when another window is listed first', (t) => {
  const focused = fakeWindow()
  const other = fakeWindow(true)
  t.mock.method(BrowserWindow, 'getFocusedWindow', () => focused.win)
  t.mock.method(BrowserWindow, 'getAllWindows', () => [other.win, focused.win])

  newNote(() => assert.fail('the focused window should be reused'))

  assert.deepEqual(focused.calls, ['New Note'])
  assert.deepEqual(other.calls, [])
})

test('New Note opens a window when none exists and dispatches after it loads', (t) => {
  const {win, webContents, calls} = fakeWindow()
  const open = t.mock.fn(() => win)

  newNote(open)

  assert.equal(open.mock.callCount(), 1)
  assert.deepEqual(calls, [])
  webContents.emit('did-finish-load')
  webContents.emit('did-finish-load')
  assert.deepEqual(calls, ['New Note'])
})

test('the app menu checks for updates and offers a restart only once a build is staged', (t) => {
  const setMenu = t.mock.method(Menu, 'setApplicationMenu')
  const check = t.mock.fn(async (): Promise<UpdateState> => ({status: 'current'}))
  const install = t.mock.fn()
  const open = () => fakeWindow().win
  const render = (state: UpdateState) => {
    installMenu(open, {state, check, install})
    const submenu = setMenu.mock.calls.at(-1)?.arguments[0].find((item) => item.role === 'appMenu')?.submenu
    assert(Array.isArray(submenu))
    const action = submenu[1]
    return {label: action.label, enabled: action.enabled, status: submenu[2].label, click: () => Reflect.apply(action.click!, null, [])}
  }
  const disabled = render({status: 'disabled'})
  assert.equal(disabled.label, 'Check for Updates…')
  assert.equal(disabled.enabled, false)
  const idle = render({status: 'idle'})
  assert.equal(idle.label, 'Check for Updates…')
  assert.equal(idle.enabled, true)
  idle.click()
  assert.equal(check.mock.callCount(), 1)
  assert.equal(install.mock.callCount(), 0)
  assert.equal(render({status: 'error', reason: 'transfer'}).enabled, true)
  const timeout = render({status: 'error', reason: 'restart-required'})
  assert.equal(timeout.enabled, false)
  assert.equal(timeout.status, 'Update timed out. Quit and reopen Barkever to try again.')
  const ready = render({status: 'ready', version: '1.2.0'})
  assert.equal(ready.label, 'Restart to Update to 1.2.0…')
  ready.click()
  assert.equal(install.mock.callCount(), 1)
})
