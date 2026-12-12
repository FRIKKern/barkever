import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement, type ReactNode} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Made} from './made.ts'
import type {Making} from './MakeFailed.tsx'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const {madeDay} = await import('./today.ts')

const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const {attempt, once, outOfRoom} = await import('./made.ts')
const {useMaking, failText} = await import('./MakeFailed.tsx')
const {hear} = await import('./heard.ts')
await unregister()

const quota = () => Object.assign(new Error('The quota has been exceeded.'), {name: 'QuotaExceededError'})
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))
const quiet = <T>(run: () => T): T => {
  const warn = console.warn
  console.warn = () => {}
  try {
    return run()
  } finally {
    console.warn = warn
  }
}

function mount() {
  document.body.innerHTML = '<button id="new">New note</button><input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const seen: {made?: (what: Making) => Made} = {}
  const elsewhere: string[] = []
  function Harness() {
    const making = useMaking(() => elsewhere.push('search'))
    seen.made = making.made
    return making.notice as ReactNode
  }
  act(() => root.render(createElement(Harness)))
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  const region = () => document.querySelectorAll('#heard')
  return {root, made: (what: Making) => seen.made!(what), q, region, elsewhere}
}

test('a failed new note keeps trying only when asked, and a later success runs once', async () => {
  let tries = 0
  const calls: string[] = []
  const run = attempt(() => (++tries === 1 ? Promise.reject(quota()) : Promise.resolve()), {
    done: () => calls.push('done'),
    fail: (e, retry) => (calls.push(outOfRoom(e) ? 'full' : 'fail'), retry()),
  })
  run()
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual(calls, ['full', 'done'])
  assert.equal(tries, 2)
})

test('outOfRoom finds a quota error even when it is the cause', () => {
  assert.equal(outOfRoom(quota()), true)
  assert.equal(outOfRoom(new Error('wrapped', {cause: quota()})), true)
  assert.equal(outOfRoom(new Error('blocked')), false)
  assert.equal(outOfRoom(undefined), false)
})

test('today fails when its note cannot be written and is not on this device yet', async () => {
  const failing = () => Promise.reject(quota())
  const e = await quiet(() => madeDay({id: 'note-day-2026-12-12', title: 'Sat', notebook: 'nb', blockId: 'b'}, false, failing)).then(() => null, (x: unknown) => x)
  assert.ok(e instanceof Error)
  assert.equal(outOfRoom(e), true)
  await quiet(() => madeDay({id: 'note-day-2026-12-13', title: 'Sun', notebook: 'nb', blockId: 'b'}, true, failing))
  await madeDay({id: 'note-day-2026-12-14', title: 'Mon', notebook: 'nb', blockId: 'b'}, false, () => Promise.resolve())
})

test('a failed new note says so on screen with Try again, and the single body region says it once per failure', async () => {
  const {root, made, q, region} = mount()
  document.getElementById('new')!.focus()
  let retried = 0
  quiet(() => act(() => made('note').fail(new Error('blocked'), () => retried++)))
  assert.equal(q('make-failed')?.querySelector('.t')?.textContent, 'Couldn’t make a new note on this device.')
  assert.equal(q('make-failed')?.getAttribute('role'), null)
  assert.equal(q('make-failed')?.querySelector('[aria-live],[role="alert"],[role="status"]'), null)
  assert.equal(region().length, 1)
  assert.equal(region()[0].parentElement, document.body)
  assert.equal(region()[0].getAttribute('role'), 'alert')
  assert.equal(region()[0].textContent, 'Couldn’t make a new note on this device.')
  const first = region()[0].firstChild

  q('make-retry')!.focus()
  act(() => q('make-retry')!.click())
  assert.equal(retried, 1)
  quiet(() => act(() => made('note').fail(quota(), () => retried++)))
  assert.equal(region().length, 1)
  assert.notEqual(region()[0].firstChild, first, 'a second failure is a second message, even with the same words')
  assert.equal(region()[0].textContent, 'Couldn’t make a new note: this device is out of storage. Free some space, then try again.')
  assert.equal(document.activeElement, q('make-retry'), 'focus stays on Try again while it fails again')

  act(() => made('note').done())
  assert.equal(q('make-failed'), null)
  act(() => root.unmount())
  await settle()
})

test('Dismiss and Escape put focus back where it was before the failure', async () => {
  const {root, made, q, elsewhere} = mount()
  const before = document.getElementById('new')!
  before.focus()
  quiet(() => act(() => made('today').fail(new Error('blocked'), () => {})))
  assert.equal(q('make-failed')?.querySelector('.t')?.textContent, 'Couldn’t open today’s note on this device.')
  q('make-dismiss')!.focus()
  act(() => q('make-dismiss')!.click())
  assert.equal(q('make-failed'), null)
  assert.equal(document.activeElement, before)

  quiet(() => act(() => made('today').fail(new Error('blocked'), () => {})))
  before.remove()
  q('make-retry')!.focus()
  act(() => void q('make-retry')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})))
  assert.equal(q('make-failed'), null)
  assert.deepEqual(elsewhere, ['search'])

  quiet(() => act(() => made('note').fail(new Error('blocked'), () => {})))
  act(() => made('today').done())
  assert.ok(q('make-failed'), 'success of another action leaves this failure up')
  act(() => root.unmount())
  await settle()
})

test('hear keeps one region on body and replaces its line each time', () => {
  document.body.innerHTML = ''
  hear('One')
  hear('One')
  assert.equal(document.querySelectorAll('#heard').length, 1)
  assert.equal(document.querySelector('#heard')!.children.length, 1)
  assert.equal(failText({what: 'note', full: false}), 'Couldn’t make a new note on this device.')
})

test('a retry after the note was written does not write it again (refresh failed, then Try again)', async () => {
  let writes = 0
  let refreshes = 0
  const write = once(async () => void writes++)
  let retry: (() => void) | undefined
  const fails: unknown[] = []
  const run = attempt(
    () => write().then(() => (++refreshes === 1 ? Promise.reject(new Error('refresh failed')) : undefined)),
    {done: () => {}, fail: (e, again) => { fails.push(e); retry = again }},
  )
  quiet(run)
  await settle()
  assert.equal(writes, 1)
  assert.equal(fails.length, 1)
  retry?.()
  await settle()
  assert.equal(writes, 1, 'Try again must not write a blank note over the one already written')
  assert.equal(refreshes, 2)
})

test('a write that failed is tried again on Try again', async () => {
  let writes = 0
  const write = once(async () => { if (++writes === 1) throw quota() })
  await assert.rejects(write())
  await write()
  await write()
  assert.equal(writes, 2)
})
