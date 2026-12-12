import {registerHooks} from 'node:module'
import {setImmediate} from 'node:timers/promises'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {QueryClient} from '@tanstack/react-query'

const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === './session' || specifier === './session.ts'
      ? {url: 'data:text/javascript,export const meQuery = {queryKey: ["me"]}', shortCircuit: true}
      : next(specifier, context)
  },
})
const {recheckOnReconnect} = await import('./offline.ts')
hook.deregister()

const page = new EventTarget()
Object.assign(globalThis, {addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page)})
const reconnect = () => page.dispatchEvent(new Event('online'))

test('online events share the pending session check and a later event can check again', async (t) => {
  const qc = new QueryClient()
  let returned!: (me: null) => void
  const reply = new Promise<null>((resolve) => (returned = resolve))
  const fetch = t.mock.method(qc, 'fetchQuery', () => reply)
  const signedOut = t.mock.fn()
  t.after(recheckOnReconnect(qc, signedOut))
  reconnect()
  reconnect()
  returned(null)
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(signedOut.mock.callCount(), 1)
  reconnect()
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 2)
})

test('a session response that arrives after cleanup cannot sign out the old route', async (t) => {
  const qc = new QueryClient()
  let returned!: (me: null) => void
  const reply = new Promise<null>((resolve) => (returned = resolve))
  t.mock.method(qc, 'fetchQuery', () => reply)
  const signedOut = t.mock.fn()
  const stop = recheckOnReconnect(qc, signedOut)
  reconnect()
  stop()
  returned(null)
  await setImmediate()
  assert.equal(signedOut.mock.callCount(), 0)
})

test('an unreachable session endpoint leaves the owner signed in until a check succeeds', async (t) => {
  const qc = new QueryClient()
  const fetch = t.mock.method(qc, 'fetchQuery', async () => null)
  fetch.mock.mockImplementationOnce(async () => {
    throw new Error('offline')
  })
  const signedOut = t.mock.fn()
  t.after(recheckOnReconnect(qc, signedOut))
  reconnect()
  await setImmediate()
  assert.equal(signedOut.mock.callCount(), 0)
  reconnect()
  await setImmediate()
  assert.equal(signedOut.mock.callCount(), 1)
})

test('reconnecting as another account reloads before the existing replica can be used', async (t) => {
  const qc = new QueryClient()
  qc.setQueryData(['me'], {email: 'alice@example.invalid', replica: 'alice'})
  t.mock.method(qc, 'fetchQuery', async () => ({email: 'bob@example.invalid', replica: 'bob'}))
  const signedOut = t.mock.fn()
  const switched = t.mock.fn()
  t.after(recheckOnReconnect(qc, signedOut, switched))
  reconnect()
  await setImmediate()
  assert.equal(switched.mock.callCount(), 1)
  assert.equal(signedOut.mock.callCount(), 0)
})
