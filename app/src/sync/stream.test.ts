import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import type {Frame} from './stream.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../lib/online') return {url: 'data:text/javascript,export const said = []; export const reached = (ok) => void said.push(ok)', shortCircuit: true}
    return next(/^\.\.?\/[a-z/-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {openStream} = await import('./stream.ts')
const {said} = (await import('data:text/javascript,export const said = []; export const reached = (ok) => void said.push(ok)' as string)) as {said: unknown[]}
hooks.deregister()

function stream(t: TestContext, onFrame: (f: Frame) => void | Promise<void>) {
  let source!: Source
  class Source extends EventTarget {
    closed = false
    readonly url: string
    constructor(url: string) {
      super()
      this.url = url
      source = this
    }
    close() { this.closed = true }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  Object.defineProperty(globalThis, 'EventSource', {value: Source, configurable: true})
  const connection = openStream(10, 'barkever-alice', onFrame)
  t.after(() => {
    connection.close()
    if (original) Object.defineProperty(globalThis, 'EventSource', original)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })
  const send = (data: string) => source.dispatchEvent(new MessageEvent('mutation', {data}))
  return {connection, source, send}
}

test('a malformed frame closes the connection before it can reach the feed', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const received = t.mock.fn()
  const {connection, source, send} = stream(t, received)
  assert.equal(source.url, '/api/listen?since=10&replica=barkever-alice')
  send('{"eventId":"11","type":"note"}')
  assert.equal(source.closed, true)
  assert.equal(received.mock.callCount(), 0)
  assert.equal(await connection.closed, 'frame')
  assert.equal(await connection.opened, false)
  assert.equal(await connection.caughtUp, false)
})

test('a rejected frame apply closes an opened stream and lets sync reconnect', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const received: number[] = []
  const failure = Promise.reject(new Error('disk unavailable'))
  void failure.catch(() => {})
  const {connection, source, send} = stream(t, (frame) => {
    received.push(frame.eventId)
    return failure
  })
  source.dispatchEvent(new Event('welcome'))
  assert.equal(await connection.opened, true)
  send('{"eventId":11,"type":"note"}')
  await Promise.resolve()
  assert.equal(source.closed, true)
  assert.equal(await connection.closed, 'frame')
  assert.equal(await connection.caughtUp, false)
  send('{"eventId":12,"type":"note"}')
  assert.deepEqual(received, [11])
})

test('a stream the server names another account for closes, drops every frame after it and closes this account’s notes', async (t) => {
  const {isClosed, onClose} = await import('../lib/local-copy.ts')
  const closed = t.mock.fn()
  t.after(onClose(closed))
  const received = t.mock.fn()
  const {connection, source, send} = stream(t, received)
  source.dispatchEvent(new MessageEvent('moved', {data: '{"moved":"barkever-bob"}'}))
  send('{"eventId":11,"type":"note"}')
  assert.equal(source.closed, true)
  assert.equal(received.mock.callCount(), 0)
  assert.equal(await connection.closed, 'closed')
  assert.equal(await connection.opened, false)
  assert.equal(closed.mock.callCount(), 1)
  assert.equal(isClosed(), true)
})

test('a refused stream says so once, closes, and lets sync try again later', async (t) => {
  said.length = 0
  const {connection, source} = stream(t, t.mock.fn())
  source.dispatchEvent(new MessageEvent('refused', {data: '{}'}))
  source.dispatchEvent(new Event('error'))
  ;(source as unknown as {onerror?: () => void}).onerror?.()
  assert.deepEqual(said, ['refused'])
  assert.equal(source.closed, true)
  assert.equal(await connection.opened, false)
  assert.equal(await connection.closed, 'closed')
})
