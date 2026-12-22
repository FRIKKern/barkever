import {expect, test, type Page} from '@playwright/test'
import {ORIGIN, build, serve, stop} from './own-server'
import {DATASET} from './fixtures-cleanup'
import {HISTORY, HISTORY_EVENTS, dropNote, ensureHistory, noteText} from './history'
import {clickCaret} from './caret'
import {holdReplay, replayWasHeld} from './held-replay'

test.describe.configure({mode: 'serial', timeout: 300_000})

const NOTE = `probe-${DATASET}`

test.beforeAll(async () => {
  test.setTimeout(300_000)
  await ensureHistory(NOTE)
  build('history')
  await serve('history', {dataset: HISTORY})
})
test.afterAll(async () => {
  await stop()
  await dropNote(NOTE)
})

const canvas = (page: Page) => page.getByTestId('canvas')

async function open(page: Page) {
  await expect(page.getByTestId('title')).toHaveValue('Harbor redesign: sitemap', {timeout: 30_000})
  await expect(canvas(page).locator('[contenteditable="true"] > [data-bp-id]').first()).toBeAttached()
}

async function caretAtEnd(page: Page) {
  const last = canvas(page).locator('[contenteditable="true"] > [data-bp-id]').last()
  const box = (await last.boundingBox())!
  await clickCaret(last, {x: box.width - 2, y: box.height / 2})
  await page.keyboard.press('End')
}

async function savesAfterReload(page: Page, beforeReload: () => Promise<void>) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${ORIGIN}/?n=${NOTE}`)
  await open(page)
  await caretAtEnd(page)
  await page.keyboard.insertText(` Before ${Date.now()}.`)
  await expect(page.getByTestId('save-status')).toHaveText('Saved', {timeout: 15_000})
  await expect(page.getByTestId('sync-status')).toHaveText('Synced', {timeout: 15_000})
  await beforeReload()
  await page.goto(`${ORIGIN}/?n=${NOTE}`)
  await open(page)
  const mark = `After ${Date.now()}.`
  await caretAtEnd(page)
  const t0 = performance.now()
  await page.keyboard.insertText(` ${mark}`)
  await expect.poll(() => noteText(NOTE), {timeout: 60_000, intervals: [25]}).toContain(mark)
  const ms = Math.round(performance.now() - t0)
  test.info().annotations.push({type: 'first save after reload', description: `${ms} ms, ${HISTORY}`})
  console.log(`first save after reload: ${ms} ms (${HISTORY}, ${HISTORY_EVENTS}+ events)`)
  expect(errors).toEqual([])
}

const NO_APP = `${ORIGIN}/sw.js`

const rewindTo = async (page: Page, cursor: number) => {
  await page.goto(NO_APP)
  await page.evaluate(async (cursor) => {
    const name = (await indexedDB.databases()).map((d) => d.name).find((n) => n?.startsWith('barkever-'))!
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => ok(r.result)
    })
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').put(cursor, 'cursor')
    tx.objectStore('meta').put([], 'seen')
    await new Promise((ok) => (tx.oncomplete = ok))
    db.close()
  }, cursor)
}

test(`with ${HISTORY_EVENTS} events of history, a reload after a short session asks for no replay, and a save typed right after it reaches Barkpark`, async ({context}) => {
  const page = await context.newPage()
  const asked: (string | null)[] = []
  await savesAfterReload(page, async () => {
    await page.waitForTimeout(500)
    page.on('request', (r) => {
      const {pathname, searchParams} = new URL(r.url())
      if (pathname === '/api/listen') asked.push(searchParams.get('since'))
    })
  })
  expect(asked.length, 'the reload opened a stream').toBeGreaterThan(0)
  expect(new Set(asked), 'a session under 60 s keeps no cursor, so no stream asks for history').toEqual(new Set([null]))
})

test(`a replica last in sync before all ${HISTORY_EVENTS} events still saves before the replay has ended`, async ({context}) => {
  const page = await context.newPage()
  const replays = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/listen' && new URL(r.url()).searchParams.get('since') === '0')
  await savesAfterReload(page, async () => {
    await rewindTo(page, 0)
    await holdReplay(page)
  })
  await replays
  await replayWasHeld(page)
})
