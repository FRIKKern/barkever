import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test, type TestContext} from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {neverEndingReplay} from './held-replay.ts'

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
  close() {
    this.readyState = 2
  }
}

async function replay(t: TestContext, held: boolean) {
  let clock = 0
  t.mock.method(performance, 'now', () => clock)
  t.mock.timers.enable({apis: ['setInterval']})
  const was = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  let source!: Source
  class Opened extends Source {
    constructor() {
      super()
      source = this
    }
  }
  Object.defineProperty(globalThis, 'EventSource', {value: Opened, configurable: true, writable: true})
  t.after(() => (was ? Object.defineProperty(globalThis, 'EventSource', was) : Reflect.deleteProperty(globalThis, 'EventSource')))
  if (held) neverEndingReplay()
  const frames: number[] = []
  const stream = openStream(7, 'barkever-alice', (f) => void frames.push(f.eventId))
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
  return {stream, frames, pass, caughtUp: () => caughtUp}
}

test('a held replay lets the stream open and never catch up; without the hold it catches up after a quiet second', async (t) => {
  await t.test('held', async (t) => {
    const r = await replay(t, true)
    assert.equal(await r.stream.opened, true)
    await r.pass(60_000)
    assert.equal(r.caughtUp(), false)
    assert.ok(r.frames.length > 1000)
  })
  await t.test('not held', async (t) => {
    const r = await replay(t, false)
    await r.pass(1500)
    assert.equal(r.caughtUp(), true)
  })
})
