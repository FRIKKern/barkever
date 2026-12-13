import {randomBytes} from 'node:crypto'
import {expect, test, type Page} from '@playwright/test'
import {ORIGIN, build, serve, stop} from './own-server'
import {deleteNotes} from './fixtures-cleanup'
import {OFFLINE_TITLE} from '../src/worker/offline-page'

test.describe.configure({mode: 'serial', timeout: 120_000})

test.beforeAll(() => {
  build('a')
  build('b')
})
test.afterEach(stop)

const kept = (page: Page) =>
  page.evaluate(async () => ({
    controlled: !!navigator.serviceWorker.controller,
    caches: await caches.keys(),
    pages: (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((path) => !/^\/(assets|editor-assets)\/|^\/editor-files$/.test(path)).length,
    editor: !!(await caches.match('/editor-files')),
  }))

const servedBuild = (page: Page) => page.locator('meta[name="barkever-build"]').getAttribute('content')

const rows = (page: Page) => page.getByTestId('note-row')

const READ_ONLY = 'Read only: the editor could not load (offline, and it is not on this device yet).'

async function loadOnline(page: Page) {
  await page.goto(ORIGIN)
  await expect(rows(page).first()).toBeVisible({timeout: 30_000})
}

async function offlinePage(page: Page) {
  await expect(page.getByTestId('offline-page')).toBeVisible()
  await expect(page.getByRole('heading')).toHaveText(OFFLINE_TITLE)
  expect(await rows(page).count()).toBe(0)
  expect(await page.content()).not.toContain('Harbor redesign')
}

test('a new tab during an outage gets the offline page with no notes, and Try again opens the app once the server answers', async ({context}, info) => {
  await serve('a')
  const page = await context.newPage()
  await loadOnline(page)
  await expect.poll(() => kept(page)).toEqual({controlled: true, caches: ['barkever-static-a'], pages: 0, editor: true})
  await stop()

  for (const offline of [true, false]) {
    await context.setOffline(offline)
    const cold = await context.newPage()
    await cold.goto(`${ORIGIN}/?n=fx-note-01`)
    await offlinePage(cold)
    if (offline) {
      await cold.screenshot({path: info.outputPath('offline-page.png')})
      await cold.close()
      continue
    }
    await serve('a')
    await cold.getByTestId('try-again').click()
    await expect(cold.getByTestId('title')).toBeVisible({timeout: 30_000})
    expect(await kept(cold)).toMatchObject({pages: 0})
  }
})

test('an open app keeps its notes through an outage and opens another note from this device', async ({context}) => {
  await serve('a')
  const page = await context.newPage()
  await loadOnline(page)
  // The second note opens from this device only once the worker has kept the editor (sw.ts fill()); stopping first raced it.
  await expect.poll(() => kept(page)).toMatchObject({controlled: true, editor: true})
  await stop()
  await context.setOffline(true)
  await expect(page.getByTestId('offline')).toHaveText(/^Offline\./)
  await rows(page).filter({hasText: 'Harbor redesign: sitemap'}).click()
  await expect(page.getByTestId('title')).toHaveValue('Harbor redesign: sitemap')
  await expect(page.getByTestId('canvas')).toBeVisible()
})

async function editorUncached(page: Page) {
  await loadOnline(page)
  await expect.poll(() => kept(page)).toMatchObject({controlled: true, editor: true})
  await page.evaluate(async () => (await caches.open('barkever-static-a')).delete('/editor-files'))
  await stop()
}

const openFixtureNote = (page: Page) => page.locator('[data-testid="note-row"][data-note-id="fx-note-01"]').click()

async function editable(page: Page) {
  await expect(page.getByTestId('canvas').locator('[contenteditable="true"]')).toBeVisible({timeout: 10_000})
  await expect(page.getByTestId('body')).not.toContainText('Read only')
}

test('a note opened offline before the editor is on the device turns editable when the network returns, without a reload', async ({context}, info) => {
  await serve('a')
  const page = await context.newPage()
  await editorUncached(page)
  await context.setOffline(true)
  await openFixtureNote(page)
  await expect(page.getByTestId('body')).toContainText(READ_ONLY)
  await page.evaluate(() => Object.assign(window, {sameDocument: true}))
  await serve('a')
  await context.setOffline(false)
  await editable(page)
  expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true)
  await page.screenshot({path: info.outputPath('offline-retry-online.png')})
})

test('Barkpark comes back while the browser stays online: the open note turns editable with no click', async ({context}, info) => {
  await serve('a')
  const page = await context.newPage()
  await editorUncached(page)
  await expect(page.getByTestId('offline')).toBeVisible({timeout: 15_000})
  await openFixtureNote(page)
  await expect(page.getByTestId('body')).toContainText('Read only: the editor could not load (can’t reach Barkpark, and it is not on this device yet).')
  await page.screenshot({path: info.outputPath('cant-reach-read-only.png')})
  await page.evaluate(() => Object.assign(window, {sameDocument: true}))
  await serve('a')
  await editable(page)
  expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true)
})

test('online but the server is gone: the app says it can’t reach Barkpark and keeps the change on the device', async ({context}) => {
  await serve('a')
  const page = await context.newPage()
  await loadOnline(page)
  const foot = page.getByTestId('sync-status')
  await expect(foot).toHaveText('Synced', {timeout: 15_000})
  await page.keyboard.press('n')
  const title = page.getByTestId('title')
  await expect(title).toBeFocused()
  const id = new URL(page.url()).searchParams.get('n')!
  await stop()
  await title.pressSequentially('Typed while the server is gone')
  await expect(page.getByTestId('offline')).toHaveText('Can’t reach Barkpark. Changes stay on this device until it answers.', {timeout: 15_000})
  await expect(foot).toHaveText('Can’t reach Barkpark · 1 to sync')
  await expect(page.getByTestId('save-status')).toHaveText('Saved on this device')
  await serve('a')
  await expect(foot).toHaveText('Synced', {timeout: 20_000})
  await expect(page.getByTestId('offline')).toHaveCount(0)
  await deleteNotes([id])
})

test('a new deploy replaces the static cache on the next online load, and no build keeps a page', async ({context}) => {
  const page = await context.newPage()
  await serve('a')
  await loadOnline(page)
  await expect.poll(() => kept(page)).toMatchObject({controlled: true, caches: ['barkever-static-a'], pages: 0})
  await stop()

  await serve('b')
  await loadOnline(page)
  expect(await servedBuild(page)).toBe('b')
  await expect.poll(() => kept(page)).toMatchObject({controlled: true, caches: ['barkever-static-b'], pages: 0})
  await stop()

  await context.setOffline(true)
  const cold = await context.newPage()
  await cold.goto(ORIGIN)
  await offlinePage(cold)
})

test('back online with an ended session: every open tab shows sign-in, and the replica stays until sign-out', async ({context}) => {
  await serve('a')
  const [page, other] = [await context.newPage(), await context.newPage()]
  await loadOnline(page)
  await loadOnline(other)
  await stop()
  await context.setOffline(true)
  await expect(page.getByTestId('offline')).toBeVisible()

  await serve('a', {secret: randomBytes(32).toString('base64url')})
  await context.setOffline(false)
  for (const tab of [page, other]) {
    await expect(tab).toHaveURL(/\/sign-in/)
    expect(await rows(tab).count()).toBe(0)
  }
  expect((await page.evaluate(() => indexedDB.databases())).filter((d) => d.name?.startsWith('barkever-'))).toHaveLength(1)
})
