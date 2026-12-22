import {expect, test, type Page} from '@playwright/test'

export type Held = {frames: number; unheld: number; longestQuiet: number; lastFrame: number | null}

// The app counts a replay as over when no frame has come for this long (QUIET_MS in src/sync/stream.ts).
// held-replay.test.ts fails when the two differ.
export const REPLAY_OVER_MS = 1000

// Runs in the page. From a stream's welcome on, a frame of a type Barkever ignores arrives every 50 ms, so the replay does
// not go quiet and the app does not count as caught up. A stream opened without `since` replays nothing and is caught up
// at its welcome: there is nothing to hold, and `unheld` says so.
export function neverEndingReplay() {
  const Real = globalThis.EventSource
  const held: Held = {frames: 0, unheld: 0, longestQuiet: 0, lastFrame: null}
  ;(globalThis as unknown as {heldReplay: Held}).heldReplay = held
  globalThis.EventSource = class extends Real {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init)
      if (!/[?&]since=\d/.test(String(url))) {
        held.unheld++
        return
      }
      const heard = () => {
        const now = performance.now()
        if (held.lastFrame !== null) held.longestQuiet = Math.max(held.longestQuiet, now - held.lastFrame)
        held.lastFrame = now
      }
      this.addEventListener('mutation', heard)
      this.addEventListener(
        'welcome',
        () => {
          held.lastFrame = null
          heard()
          const going = setInterval(() => {
            if (this.readyState === 2) return clearInterval(going)
            held.frames++
            this.dispatchEvent(new MessageEvent('mutation', {data: '{"eventId":0,"type":"probe"}'}))
          }, 50)
        },
        {once: true},
      )
    }
  }
}

export const holdReplay = (page: Page) => page.addInitScript(neverEndingReplay)

const heldNow = (page: Page) =>
  page.evaluate(() => {
    const held = (globalThis as unknown as {heldReplay: Held}).heldReplay
    return {...held, longestQuiet: Math.max(held.longestQuiet, held.lastFrame === null ? 0 : performance.now() - held.lastFrame)}
  })

// Call it once the save has landed. Fails when nothing was held. Skips, with the reason, when the browser stood still so
// long that the app may have counted the replay as over: the save then proves nothing either way.
export async function replayWasHeld(page: Page) {
  const held = await heldNow(page)
  console.log(`held replay: ${held.frames} frames, longest quiet ${Math.round(held.longestQuiet)} ms`)
  expect(held.unheld, 'a stream opened without `since` has no replay to hold').toBe(0)
  expect(held.frames, 'the replay was held').toBeGreaterThan(0)
  const stoodStill = held.longestQuiet >= REPLAY_OVER_MS
  const why = `the browser stood still for ${Math.round(held.longestQuiet)} ms, so this run does not prove that the save went ahead of the replay`
  if (stoodStill) console.warn(`skipped: ${why}`)
  test.skip(stoodStill, why)
}
