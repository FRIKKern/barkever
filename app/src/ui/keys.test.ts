import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement, useEffect, useState} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141.0 Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.defineProperty(globalThis, 'navigator', {value: dom.navigator, configurable: true})
Object.assign(globalThis, {
  window: dom, document, self: dom, HTMLElement: dom.HTMLElement,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  getSelection: dom.getSelection.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {createRoot} = await import('react-dom/client')
const unregister = register()
const {usePalette} = await import('./Palette.tsx')
const {capturesKey} = await import('./keys.ts')
await unregister()

const on = (ua: string) => (dom.happyDOM.settings.navigator.userAgent = ua)

function Page() {
  const palette = usePalette()
  const [made, setMade] = useState(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => capturesKey(e) && (e.preventDefault(), setMade((n) => n + 1))
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return createElement('div', null,
    createElement('div', {contentEditable: true, suppressContentEditableWarning: true, 'data-testid': 'body'}, 'A line'),
    createElement('button', {'data-testid': 'button'}, 'Notes'),
    createElement('output', {'data-testid': 'palette'}, palette.open ? 'open' : 'closed'),
    createElement('output', {'data-testid': 'made'}, String(made)),
  )
}

async function page(t: TestContext) {
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(createElement(Page)))
  const get = (id: string) => document.querySelector(`[data-testid="${id}"]`)!
  const press = async (where: string, key: string, mods: {ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean} = {}) => {
    const el = get(where) as unknown as {focus(): void; dispatchEvent(e: unknown): boolean}
    el.focus()
    const e = new dom.KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...mods})
    await act(() => void el.dispatchEvent(e))
    return {kept: !e.defaultPrevented, palette: get('palette').textContent, made: Number(get('made').textContent)}
  }
  return press
}

test('On a Mac, Ctrl+K in the note text stays a text key and does not open Go to', async (t) => {
  on(MAC)
  const press = await page(t)
  assert.deepEqual(await press('body', 'k', {ctrlKey: true}), {kept: true, palette: 'closed', made: 0})
})

test('On a Mac, Ctrl+N in the note text stays a text key and does not make a note', async (t) => {
  on(MAC)
  const press = await page(t)
  assert.deepEqual(await press('body', 'n', {ctrlKey: true}), {kept: true, palette: 'closed', made: 0})
})

test('On a Mac, Command+K opens Go to and Command+N makes a note, in the text and on a button', async (t) => {
  on(MAC)
  const press = await page(t)
  assert.deepEqual(await press('body', 'k', {metaKey: true}), {kept: false, palette: 'open', made: 0})
  assert.deepEqual(await press('body', 'k', {metaKey: true}), {kept: false, palette: 'closed', made: 0})
  assert.deepEqual(await press('body', 'n', {metaKey: true}), {kept: false, palette: 'closed', made: 1})
  assert.deepEqual(await press('button', 'n', {metaKey: true}), {kept: false, palette: 'closed', made: 2})
})

test('On Windows and Linux, Ctrl+K opens Go to and Ctrl+N makes a note', async (t) => {
  on(WINDOWS)
  const press = await page(t)
  assert.deepEqual(await press('body', 'k', {ctrlKey: true}), {kept: false, palette: 'open', made: 0})
  assert.deepEqual(await press('body', 'k', {ctrlKey: true}), {kept: false, palette: 'closed', made: 0})
  assert.deepEqual(await press('body', 'n', {ctrlKey: true}), {kept: false, palette: 'closed', made: 1})
})

test('On Windows and Linux, the Windows key with K or N is left to the system', async (t) => {
  on(WINDOWS)
  const press = await page(t)
  assert.deepEqual(await press('body', 'k', {metaKey: true}), {kept: true, palette: 'closed', made: 0})
  assert.deepEqual(await press('button', 'n', {metaKey: true}), {kept: true, palette: 'closed', made: 0})
})

test('VoiceOver keys and plain N keep working as before', async (t) => {
  on(MAC)
  const press = await page(t)
  assert.deepEqual(await press('body', 'k', {ctrlKey: true, altKey: true}), {kept: true, palette: 'closed', made: 0})
  assert.deepEqual(await press('button', 'n', {ctrlKey: true, altKey: true}), {kept: true, palette: 'closed', made: 0})
  assert.deepEqual(await press('body', 'n'), {kept: true, palette: 'closed', made: 0})
  assert.deepEqual(await press('button', 'n'), {kept: false, palette: 'closed', made: 1})
})
