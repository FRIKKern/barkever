import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {registerHooks} from 'node:module'
import {before, test} from 'node:test'
import type {BrowserWindow as ElectronWindow} from 'electron'

export const BrowserWindow = {
  getFocusedWindow: (): ElectronWindow | null => null,
  getAllWindows: (): ElectronWindow[] => [],
}

export const Menu = {}

let newNote: typeof import('./menu.ts').newNote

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
