import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {HEARD, heard, sendWords, SETTLE_MS, STALL_MS, syncTeller, type Sync} from './sync-heard.ts'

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

const CHECKED_NOTHING = 'Checked with Barkpark. Nothing left to send.'

function checkingAfterReconnect(t: TestContext) {
  const told = teller(t, off(0))
  told.tell.see(on(0, true))
  told.settle()
  assert.deepEqual(told.said, [HEARD.checking])
  return told
}

test('a check that stays unconfirmed past the stall wait says so once', (t) => {
  const {said} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS - 1)
  assert.deepEqual(said, [HEARD.checking])
  t.mock.timers.tick(1)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled])
})

test('a check that keeps retrying is still one stall line, however long it goes', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  for (let i = 1; i <= 30; i++) {
    tell.see(on(i % 3, true))
    settle()
    t.mock.timers.tick(2000)
  }
  t.mock.timers.tick(STALL_MS * 5)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled])
})

test('a stalled check that later succeeds says Checked, and nothing stale after', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS)
  tell.see(on(0, false))
  settle()
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled, CHECKED_NOTHING])
})

test('a check that succeeds in time says no stall line', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS - SETTLE_MS - 100)
  tell.see(on(0, false))
  settle()
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.checking, CHECKED_NOTHING])
})

test('dropping offline while the check stalls says Offline, never a stale stall line', (t) => {
  const {said, tell} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS - 100)
  tell.see(off(0))
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.checking, HEARD.offline])
})

test('a new check after a stall and a drop is timed afresh', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS)
  tell.see(off(0))
  settle()
  tell.see(on(0, true))
  settle()
  t.mock.timers.tick(STALL_MS)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled, HEARD.offline, HEARD.checking, HEARD.stalled])
})

test('a teller started from where the last one stopped says the change that was still settling', (t) => {
  const {said, tell} = teller(t, on(0))
  tell.see(off(0))
  t.mock.timers.tick(SETTLE_MS / 2)
  const carry = tell.stop()
  const next = syncTeller(off(0), (text) => said.push(text), {from: carry})
  t.mock.timers.tick(SETTLE_MS)
  assert.deepEqual(said, [HEARD.offline])
  next.stop()
})

test('a teller started from a stalled check does not say the stall line again', (t) => {
  const {said, tell} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS)
  const carry = tell.stop()
  const next = syncTeller(on(0, true), (text) => said.push(text), {from: carry})
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled])
  next.stop()
})

test('a teller started mid-check still says the stall line, once, after a full wait', (t) => {
  const {said, tell} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS / 2)
  const carry = tell.stop()
  const next = syncTeller(on(0, true), (text) => said.push(text), {from: carry})
  t.mock.timers.tick(STALL_MS - 1)
  assert.deepEqual(said, [HEARD.checking])
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.checking, HEARD.stalled])
  next.stop()
})

test('a check that finished and then falls back again is timed from the new fallback', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  t.mock.timers.tick(STALL_MS / 4)
  tell.see(on(0, false))
  settle()
  t.mock.timers.tick(STALL_MS / 4)
  tell.see(on(0, true))
  settle()
  assert.deepEqual(said, [HEARD.checking, CHECKED_NOTHING, HEARD.localCopy])
  t.mock.timers.tick(STALL_MS - 1)
  assert.deepEqual(said, [HEARD.checking, CHECKED_NOTHING, HEARD.localCopy])
  t.mock.timers.tick(1)
  assert.deepEqual(said, [HEARD.checking, CHECKED_NOTHING, HEARD.localCopy, HEARD.stalled])
})

// A flap as the app sees it: going offline drops to this device's copy (lostContact), so the
// connection comes back as online + local copy, and the copy clears once Barkpark has checked it.
function flap(tell: ReturnType<typeof syncTeller>, t: TestContext, ms = 500, pending = 0) {
  tell.see(off(pending))
  t.mock.timers.tick(ms)
  tell.see(on(pending, true))
}

test('a 0.5 s flap is silent: nothing going away, nothing coming back, nothing when the check clears', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  settle()
  tell.see(on(0, false))
  settle()
  t.mock.timers.tick(STALL_MS * 2)
  assert.deepEqual(said, [])
})

test('a 0.5 s flap with changes waiting is silent too', (t) => {
  const {said, tell, settle} = teller(t, on(1))
  flap(tell, t, 500, 1)
  settle()
  tell.see(on(1, false))
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [])
})

test('a 2 s outage says the offline line once and the back line once', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  t.mock.timers.tick(2000)
  tell.see(off(1))
  tell.see(on(1, true))
  settle()
  tell.see(on(1, false))
  settle()
  assert.deepEqual(said, [HEARD.offline, HEARD.checking, 'Checked with Barkpark. Sending 1 change.'])
  assert.equal(said.filter((s) => s === HEARD.offline).length, 1)
  assert.equal(said.filter((s) => s === HEARD.checking).length, 1)
})

test('a flap back online during a real outage does not say Offline or Back online again', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  tell.see(off(0))
  settle()
  for (let i = 0; i < 3; i++) {
    tell.see(on(0, true))
    t.mock.timers.tick(300)
    tell.see(off(0))
    t.mock.timers.tick(300)
  }
  settle()
  assert.deepEqual(said, [HEARD.offline])
  tell.see(on(0, true))
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [HEARD.offline, HEARD.checking, CHECKED_NOTHING])
})

test('the stall line still comes once, a full wait after a silent flap leaves a check that never confirms', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  settle()
  t.mock.timers.tick(STALL_MS - 1)
  assert.deepEqual(said, [])
  t.mock.timers.tick(1)
  t.mock.timers.tick(STALL_MS * 3)
  assert.deepEqual(said, [HEARD.stalled])
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [HEARD.stalled, CHECKED_NOTHING])
})

test('a real outage after a silent flap is said in full, including its check', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  settle()
  tell.see(off(0))
  settle()
  tell.see(on(0, true))
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [HEARD.offline, HEARD.checking, CHECKED_NOTHING])
})

test('falling back to this device’s copy later, with no drop, is still said after a silent flap', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  settle()
  tell.see(on(0, false))
  settle()
  tell.see(on(0, true))
  settle()
  assert.deepEqual(said, [HEARD.localCopy])
})

test('a flap during a check that was said keeps the check’s end said', (t) => {
  const {said, tell, settle} = checkingAfterReconnect(t)
  flap(tell, t)
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [HEARD.checking, CHECKED_NOTHING])
})

test('a flap while changes are still sending does not lose All changes reached', (t) => {
  const {said, tell, settle} = teller(t, off(2))
  tell.see(on(2))
  settle()
  flap(tell, t, 500, 2)
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [sending(2), HEARD.allSent])
})

test('a remount in the middle of a flap keeps it silent', (t) => {
  const {said, tell} = teller(t, on(0))
  tell.see(off(0))
  t.mock.timers.tick(500)
  const carry = tell.stop()
  const next = syncTeller(on(0, true), (text) => said.push(text), {from: carry})
  t.mock.timers.tick(SETTLE_MS)
  next.see(on(0, false))
  t.mock.timers.tick(SETTLE_MS)
  assert.deepEqual(said, [])
  next.stop()
})

test('a remount after a silent flap keeps the check’s end silent', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  settle()
  const carry = tell.stop()
  const next = syncTeller(on(0, true), (text) => said.push(text), {from: carry})
  next.see(on(0, false))
  t.mock.timers.tick(SETTLE_MS)
  assert.deepEqual(said, [])
  next.stop()
})

test('after stop, a flap’s check clearing says nothing', (t) => {
  const {said, tell, settle} = teller(t, on(0))
  flap(tell, t)
  tell.stop()
  settle()
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [])
})

test('a flap whose check already cleared within the wait still says All changes reached when the count hits 0', (t) => {
  const {said, tell, settle} = teller(t, off(2))
  tell.see(on(2))
  settle()
  flap(tell, t, 500, 2)
  t.mock.timers.tick(200)
  tell.see(on(0, false))
  settle()
  assert.deepEqual(said, [sending(2), HEARD.allSent])
})

// #213 review: SaveLabel no longer says offline or can't-reach, so a cold start in either state must be said here.
for (const [name, start, words] of [['offline', off(), HEARD.offline], ['unable to reach Barkpark', away(), HEARD.unreachable]] as const) {
  test(`opening the app already ${name} says it once, after the settle wait`, (t) => {
    const {said, settle} = teller(t, start)
    assert.deepEqual(said, [], 'not before the wait')
    settle()
    assert.deepEqual(said, [words])
    t.mock.timers.tick(STALL_MS * 2)
    assert.deepEqual(said, [words], 'and only once')
  })
}

test('opening the app online still says nothing', (t) => {
  const {said, settle} = teller(t, on())
  settle()
  t.mock.timers.tick(STALL_MS * 2)
  assert.deepEqual(said, [])
})

test('a teller that carries on from another, already offline, does not say it again', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const said: string[] = []
  const first = syncTeller(off(), (text) => said.push(text))
  t.mock.timers.tick(SETTLE_MS)
  const carry = first.stop()
  syncTeller(off(), (text) => said.push(text), {from: carry})
  t.mock.timers.tick(SETTLE_MS * 2)
  assert.deepEqual(said, [HEARD.offline])
})

test('a remount before the settle wait still says the cold start once, and the next teller does not repeat it', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const said: string[] = []
  const first = syncTeller(off(), (text) => said.push(text))
  t.mock.timers.tick(SETTLE_MS / 2)
  const second = syncTeller(off(), (text) => said.push(text), {from: first.stop()})
  t.mock.timers.tick(SETTLE_MS)
  assert.deepEqual(said, [HEARD.offline])
  syncTeller(off(), (text) => said.push(text), {from: second.stop()})
  t.mock.timers.tick(SETTLE_MS * 2)
  assert.deepEqual(said, [HEARD.offline])
})
