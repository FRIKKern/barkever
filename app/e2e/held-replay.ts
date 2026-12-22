import {expect, type Page} from '@playwright/test'

type Held = {heldFrames?: number}

// Runs in the page. From the stream's welcome on, a frame of a type Barkever ignores arrives every 50 ms, so the replay
// never goes quiet and the app never counts as caught up, however fast or slow the machine is.
export function neverEndingReplay() {
  const Real = globalThis.EventSource
  globalThis.EventSource = class extends Real {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init)
      this.addEventListener(
        'welcome',
        () => {
          const going = setInterval(() => {
            if (this.readyState === 2) return clearInterval(going)
            const held = globalThis as unknown as Held
            held.heldFrames = (held.heldFrames ?? 0) + 1
            this.dispatchEvent(new MessageEvent('mutation', {data: '{"eventId":0,"type":"probe"}'}))
          }, 50)
        },
        {once: true},
      )
    }
  }
}

export const holdReplay = (page: Page) => page.addInitScript(neverEndingReplay)
export const replayWasHeld = (page: Page) => expect.poll(() => page.evaluate(() => (globalThis as unknown as Held).heldFrames ?? 0), {message: 'the replay is still running'}).toBeGreaterThan(0)
