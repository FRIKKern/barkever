import {expect, test} from '@playwright/test'
import {canvas, synced} from './devices'

test.use({serviceWorkers: 'block'})

const warmup = 'warm '
const sample = 'the harbor lights turn on as the last boat reaches the pier'

test('J01: the capture shortcut focuses a new title and typing reaches the next frame offline', async ({page, context}) => {
  await page.goto('/?n=fx-note-01')
  await expect(canvas(page).locator('[contenteditable="true"]')).toBeVisible()
  await page.getByTestId('side-all').click()
  const title = page.getByTestId('title')
  await expect(title).toHaveCount(0)
  await expect(page.getByTestId('new-note')).toBeEnabled()
  await synced(page)

  await context.setOffline(true)
  await expect(page.getByTestId('sync-status')).toHaveText('Offline')
  const requests: string[] = []
  context.on('request', (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`))
  await context.route('**/*', (route) => route.abort('internetdisconnected'))

  const row = page.locator('[data-testid="note-row"][data-note-id="fx-note-01"]')
  await row.focus()
  await expect(row).toBeFocused()
  const shortcut = await page.evaluateHandle(() => {
    let keydown: number | undefined
    let toFocus: number | undefined
    window.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n' && event.target instanceof Element && event.target.closest('[data-testid="note-row"]')) {
        keydown = event.timeStamp
      }
    }, true)
    window.addEventListener('focus', (event) => {
      if (keydown !== undefined && toFocus === undefined && event.target instanceof HTMLTextAreaElement && event.target.dataset.testid === 'title') {
        toFocus = performance.now() - keydown
      }
    }, true)
    return {toFocus: () => toFocus}
  })

  await page.keyboard.press('ControlOrMeta+n')
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('')
  await expect(page).toHaveURL(/[?&]n=note-/)
  const toFocus = await shortcut.evaluate((probe) => probe.toFocus())

  const frames = await title.evaluateHandle((element, text) => {
    const field = element as HTMLTextAreaElement
    const samples: Promise<{ms: number; shown: boolean}>[] = []
    let keydown: KeyboardEvent | undefined
    field.addEventListener('keydown', (event) => (keydown = event))
    field.addEventListener('input', () => {
      if (!keydown) return
      const {timeStamp, key} = keydown
      keydown = undefined
      const expected = text.slice(0, samples.length + 1)
      samples.push(new Promise((resolve) => {
        requestAnimationFrame(() => {
          const ms = performance.now() - timeStamp
          const shown = key === expected.at(-1) && field.value.startsWith(expected) && field.checkVisibility({visibilityProperty: true, opacityProperty: true})
          resolve({ms, shown})
        })
      }))
    })
    return samples
  }, warmup + sample)

  for (const key of warmup + sample) {
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 6))
    }))
    await page.keyboard.press(key === ' ' ? 'Space' : key)
  }
  const measured = (await frames.evaluate((samples) => Promise.all(samples))).slice(warmup.length)
  const sorted = measured.map(({ms}) => ms).sort((a, b) => a - b)
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
  const max = sorted.at(-1)
  console.log(`J01 offline: Cmd/Ctrl-N → focused title ${toFocus?.toFixed(2)} ms; keystroke → visible frame p95 ${p95?.toFixed(2)} ms, max ${max?.toFixed(2)} ms over ${measured.length} keys; ${requests.length} requests`)

  await expect(title).toHaveValue(warmup + sample)
  expect.soft(requests, 'no requests during offline capture and typing').toEqual([])
  expect.soft(toFocus, 'shortcut to focus in the page').toBeLessThanOrEqual(1000)
  expect(measured).toHaveLength(sample.length)
  expect(measured.filter(({shown}) => shown)).toHaveLength(sample.length)
  expect(p95, 'keydown to the next frame with visible title text').toBeLessThanOrEqual(16)
})
