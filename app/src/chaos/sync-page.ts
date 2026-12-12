import assert from 'node:assert/strict'
import type {TestContext} from 'node:test'
import {setImmediate} from 'node:timers/promises'

export class Source extends EventTarget {
  static opened: Source[] = []
  closed = false
  readonly url: URL
  constructor(url: string) {
    super()
    this.url = new URL(url, 'https://barkever.invalid')
    Source.opened.push(this)
  }
  close() { this.closed = true }
  welcome() { this.dispatchEvent(new Event('welcome')) }
  send(frame: object) { this.dispatchEvent(new MessageEvent('mutation', {data: JSON.stringify(frame)})) }
  moved(replica: string | null) { this.dispatchEvent(new MessageEvent('moved', {data: JSON.stringify({moved: replica})})) }
  fail() { this.dispatchEvent(new Event('error')) }
  set onerror(listener: () => void) { this.addEventListener('error', listener) }
}

export function syncPage(t: TestContext) {
  Source.opened = []
  const page = new EventTarget()
  const originals = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({window: page, dispatchEvent: page.dispatchEvent.bind(page), EventSource: Source, BroadcastChannel: class { postMessage() {} }})) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, {value, configurable: true})
  }
  t.mock.getter(globalThis, 'navigator', () => ({
    onLine: true,
    locks: {request: (_name: string, _options: unknown, work: (lock: object) => Promise<void>) => work({})},
  }) as unknown as Navigator)
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'))
  t.mock.method(console, 'warn', () => {})
  t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
  t.after(async () => {
    page.dispatchEvent(new Event('offline'))
    await setImmediate()
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original)
      else Reflect.deleteProperty(globalThis, name)
    }
  })
  const advance = async (ms: number) => {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  return {sources: Source.opened, advance}
}
