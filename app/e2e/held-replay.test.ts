import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {neverEndingReplay, REPLAY_OVER_MS, type Held} from './held-replay.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../lib/online') return {url: 'data:text/javascript,export const reached = () => {}', shortCircuit: true}
    return next(/^\.\.?\/[a-z/-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
})
const {openStream} = await import('../src/sync/stream.ts')
hooks.deregister()

class Source extends EventTarget {
  readyState = 1
  readonly url: string
  constructor(url: string) {
    super()
    this.url = url
  }
  close() {
    this.readyState = 2
  }
}

async function replay(t: TestContext, held: boolean, since: number | null = 7) {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({apis: ['setInterval']})
  const was = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  let source!: Source
  class Opened extends Source {
    constructor(url: string) {
      super(url)
      source = this
    }
  }
  Object.defineProperty(globalThis, 'EventSource', {value: Opened, configurable: true, writable: true})
  t.after(() => {
    if (was) Object.defineProperty(globalThis, 'EventSource', was)
    else Reflect.deleteProperty(globalThis, 'EventSource')
    Reflect.deleteProperty(globalThis, 'heldReplay')
  })
  if (held) neverEndingReplay()
  const frames: number[] = []
  const stream = openStream(since, 'barkever-alice', (f) => void frames.push(f.eventId))
  t.after(() => stream.close())
  let caughtUp = false
  void stream.caughtUp.then((ok) => (caughtUp = ok))
  source.dispatchEvent(new Event('welcome'))
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 50) {
      clock += 50
      t.mock.timers.tick(50)
    }
    await setImmediate()
  }
  const standStill = async (ms: number) => {
    clock += ms
    t.mock.timers.tick(50)
    await setImmediate()
  }
  const hold = () => (globalThis as unknown as {heldReplay: Held}).heldReplay
  return {stream, frames, pass, standStill, hold, caughtUp: () => caughtUp}
}

test('a held replay lets the stream open and never catch up', async (t) => {
  const r = await replay(t, true)
  assert.equal(await r.stream.opened, true)
  await r.pass(60_000)
  assert.equal(r.caughtUp(), false)
  assert.ok(r.frames.length > 1000)
  assert.equal(r.hold().unheld, 0)
  assert.equal(r.hold().longestQuiet, 50)
})

test('without the hold, the same stream catches up after a quiet second', async (t) => {
  const r = await replay(t, false)
  await r.pass(REPLAY_OVER_MS - 50)
  assert.equal(r.caughtUp(), false)
  await r.pass(50)
  assert.equal(r.caughtUp(), true)
})

test('a stream without a cursor has nothing to hold: it is caught up at once, and the hold says so', async (t) => {
  const r = await replay(t, true, null)
  await r.pass(50)
  assert.equal(r.caughtUp(), true)
  assert.equal(r.hold().unheld, 1)
  assert.equal(r.hold().frames, 0)
})

test('a browser that stands still long enough to end the replay is told apart from one that does not', async (t) => {
  for (const [ms, over] of [[REPLAY_OVER_MS - 50, false], [REPLAY_OVER_MS, true]] as const) await t.test(`${ms} ms`, async (t) => {
    const r = await replay(t, true)
    await r.pass(500)
    await r.standStill(ms)
    assert.equal(r.caughtUp(), over)
    assert.equal(r.hold().longestQuiet >= REPLAY_OVER_MS, over)
  })
})
