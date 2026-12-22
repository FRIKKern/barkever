import {Window} from 'happy-dom'
import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {after, test} from 'node:test'
import {register} from 'tsx/esm/api'

const window = new Window({url: 'https://barkever.test/'})
const {document} = window
Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  Event: window.Event,
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  dispatchEvent: window.dispatchEvent.bind(window),
  BroadcastChannel: class {
    onmessage = null
    postMessage() {}
    close() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
})
Object.defineProperty(globalThis, 'navigator', {value: window.navigator, configurable: true})

const {newDevice, use} = await import('../chaos/fake-db.ts')
use(newDevice('dev-sync-heard'))
const unregister = register()
const {act, createElement} = await import('react')
const {createRoot} = await import('react-dom/client')
const {SyncHeard} = await import('./SyncHeard.tsx')
const {reached} = await import('../lib/online.ts')
const {HEARD} = await import('../lib/sync-heard.ts')
await unregister()
after(() => window.happyDOM.close())

const WAIT = 50

async function mount(stall?: number) {
  const box = document.createElement('div')
  document.body.append(box)
  const root = createRoot(box as unknown as Element)
  await act(async () => root.render(createElement(SyncHeard, {wait: WAIT, stall})))
  const region = () => box.querySelector('[data-testid="sync-heard"]')
  return {region, unmount: () => act(async () => root.unmount())}
}

const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))

test('the sync region is in the page and empty before anything changes, so the first change is heard', async () => {
  const {region, unmount} = await mount()
  assert.equal(region()?.getAttribute('role'), 'status')
  assert.equal(region()?.textContent, '')
  await unmount()
})

test('losing Barkpark is said once after it holds, and its return is said too', async () => {
  const {region, unmount} = await mount()
  await act(async () => reached(false))
  assert.equal(region()?.textContent, '')
  await pause(WAIT * 3)
  assert.equal(region()?.textContent, HEARD.unreachable)
  await act(async () => reached(true))
  await pause(WAIT * 3)
  assert.equal(region()?.textContent, HEARD.checking)
  await unmount()
})

test('a check that stays unconfirmed is said once, and the region keeps that line', async () => {
  const {region, unmount} = await mount(WAIT * 4)
  await act(async () => reached(false))
  await pause(WAIT * 3)
  await act(async () => reached(true))
  await pause(WAIT * 3)
  assert.equal(region()?.textContent, HEARD.checking)
  await pause(WAIT * 6)
  assert.equal(region()?.textContent, HEARD.stalled)
  await unmount()
})

test('opening or closing the map within the wait does not lose the change', async () => {
  const first = await mount()
  await act(async () => reached(false))
  await pause(WAIT / 2)
  await first.unmount()
  const {region, unmount} = await mount()
  await pause(WAIT * 3)
  assert.equal(region()?.textContent, HEARD.unreachable)
  await act(async () => reached(true))
  await pause(WAIT * 3)
  await unmount()
})

test('Shell mounts the region in both layouts, and the banner no longer speaks over it', () => {
  const shell = readFileSync(new URL('./Shell.tsx', import.meta.url), 'utf8')
  assert.equal(shell.match(/<SyncHeard \/>/g)?.length, 2)
  const banner = shell.slice(shell.indexOf('className="offline"'), shell.indexOf('className="offline"') + 120)
  assert.doesNotMatch(banner, /role=|aria-live/)
})

test('losing access says so, and never that Barkpark cannot be reached', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host as unknown as HTMLElement)
  await act(async () => reached(true))
  await act(async () => root.render(createElement(SyncHeard, {wait: WAIT})))
  await act(async () => {
    reached('refused')
    await new Promise((done) => setTimeout(done, WAIT * 3))
  })
  assert.equal(host.textContent, HEARD.refused)
  await act(async () => (reached(true), root.unmount()))
})
