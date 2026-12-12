import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {HEARD, heard, sendWords, SETTLE_MS, syncTeller, type Sync} from './sync-heard.ts'

const sending = (n: number) => sendWords(HEARD.back, n).say

const on = (pending: number | null = 0, localCopy = false): Sync => ({reach: 'online', localCopy, pending})
const off = (pending: number | null = 0): Sync => ({reach: 'offline', localCopy: false, pending})
const away = (pending: number | null = 0): Sync => ({reach: 'unreachable', localCopy: false, pending})

function teller(t: TestContext, first: Sync = on()) {
  t.mock.timers.enable({apis: ['setTimeout']})
  const said: string[] = []
  const tell = syncTeller(first, (text) => said.push(text))
  const settle = () => t.mock.timers.tick(SETTLE_MS)
  return {said, tell, settle}
}

test('going offline or losing Barkpark says what happens to changes', () => {
  assert.equal(heard(on(), off(), false).say, HEARD.offline)
  assert.equal(heard(on(), away(), false).say, HEARD.unreachable)
  assert.equal(heard(off(), away(), false).say, HEARD.unreachable)
})

test('a reconnect says how many changes are being sent, and with nothing waiting says so', () => {
  assert.deepEqual(heard(off(3), on(3), false), {say: sending(3), armed: true})
  assert.equal(sending(1), 'Back online. Sending 1 change.')
  assert.deepEqual(heard(off(), on(0), false), {say: 'Back online. Nothing left to send.', armed: false})
})
test('a reconnect with an unknown count says only Back online, and never claims later that everything arrived', (t) => {
  const {said, tell, settle} = teller(t, off(null))
  tell.see(on(null))
  settle()
  tell.see(on(0))
  settle()
  assert.deepEqual(said, [HEARD.back])
})

test('a reconnect before Barkpark has checked this device says Checking, not that nothing is left to send', (t) => {
  const {said, tell, settle} = teller(t, off(0))
  tell.see(on(0, true))
  settle()
  assert.deepEqual(said, [HEARD.checking])
  tell.see(on(2, true))
  settle()
  assert.deepEqual(said, [HEARD.checking])
  tell.see(on(2, false))
  settle()
  assert.deepEqual(said, [HEARD.checking, 'Checked with Barkpark. Sending 2 changes.'])
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [HEARD.checking, 'Checked with Barkpark. Sending 2 changes.', HEARD.allSent])
})

test('falling back to this device’s copy while online is said once', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(on(0, true))
  settle()
  tell.see(on(1, true))
  settle()
  assert.deepEqual(said, [HEARD.localCopy])
})

test('All changes reached Barkpark is said only after the count was seen at 0, once', (t) => {
  const {said, tell, settle} = teller(t, off(2))
  tell.see(on(2))
  settle()
  tell.see(on(1))
  settle()
  assert.deepEqual(said, [sending(2)])
  tell.see(on(0))
  settle()
  tell.see(on(1))
  settle()
  tell.see(on(0))
  settle()
  assert.deepEqual(said, [sending(2), HEARD.allSent])
})

test('an ordinary save while online is silent', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(on(1))
  settle()
  tell.see(on(0))
  settle()
  assert.deepEqual(said, [])
})
test('the count that settles is the newest one, not the one that started the wait', (t) => {
  const {said, tell, settle} = teller(t, off(2))
  tell.see(on(2))
  settle()
  tell.see(on(0))
  t.mock.timers.tick(SETTLE_MS / 2)
  tell.see(on(1))
  settle()
  assert.deepEqual(said, [sending(2)])
})

test('a drop that comes back within the wait is not heard as Offline after you are back', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  t.mock.timers.tick(SETTLE_MS - 100)
  tell.see(on(0))
  settle()
  settle()
  assert.deepEqual(said, [])
})

test('a new connection state restarts the wait, so the last one is what is said', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  t.mock.timers.tick(SETTLE_MS - 100)
  tell.see(away(0))
  t.mock.timers.tick(200)
  assert.deepEqual(said, [])
  settle()
  assert.deepEqual(said, [HEARD.unreachable])
})

test('a count ticking while offline does not hold back Offline', (t) => {
  const {said, tell} = teller(t, on(0))
  tell.see(off(0))
  for (let i = 1; i <= 5; i++) {
    t.mock.timers.tick(SETTLE_MS / 3)
    tell.see(off(i))
  }
  assert.deepEqual(said, [HEARD.offline])
})
test('after stop nothing is said, even with a wait in flight', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  tell.stop()
  settle()
  assert.deepEqual(said, [])
})

test('a change seen after stop starts no wait and says nothing', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.stop()
  tell.see(off(0))
  settle()
  assert.deepEqual(said, [])
})
test('one message per change: more changes queued while offline are not said again', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  settle()
  tell.see(off(1))
  settle()
  tell.see(off(2))
  settle()
  tell.see(off(2))
  settle()
  assert.deepEqual(said, [HEARD.offline])
})

test('a flapping network settles into one message', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  for (const s of [off(0), on(0), off(0), on(0), off(0)]) {
    tell.see(s)
    t.mock.timers.tick(300)
  }
  settle()
  assert.deepEqual(said, [HEARD.offline])
})
