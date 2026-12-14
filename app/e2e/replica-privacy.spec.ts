import {expect, test, type Page} from '@playwright/test'
import {ACCOUNT} from './account'

const replicas = (page: Page) =>
  page.evaluate(async () => ({
    dbs: (await indexedDB.databases()).map((d) => d.name ?? '').filter((n) => n.startsWith('barkever')),
    journals: Object.keys(localStorage).filter((k) => k.endsWith('-journal')),
    owner: localStorage.getItem('barkever-owner') !== null,
    // #152: the service worker keeps build and editor files only, never a page (it held the signed-in page before).
    pages: (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((path) => !/^\/(assets|editor-assets)\/|^\/editor-files$/.test(path)).length,
  }))

// The worker has installed, taken this tab and stored the editor files: everything it will cache for this session.
const workerSettled = (page: Page) =>
  page.evaluate(async () => !!navigator.serviceWorker.controller && (await caches.keys()).some((k) => k.startsWith('barkever-static-')) && !!(await caches.match('/editor-files')))

test.use({storageState: {cookies: [], origins: []}})

test('sign out drops this device’s copy of the notes and its owner, and no page is ever cached; the next sign-in starts from Barkpark', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.getByLabel('Email', {exact: true}).fill(ACCOUNT.email)
  await page.getByLabel('Password', {exact: true}).fill(ACCOUNT.password)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect(page.getByTestId('note-row').first()).toBeVisible({timeout: 20_000})

  await expect.poll(() => workerSettled(page), {timeout: 20_000}).toBe(true)
  const signedIn = await replicas(page)
  expect(signedIn.pages, 'no cached page carries the signed-in user’s notes (#152)').toBe(0)
  expect(signedIn.owner).toBe(true)
  expect(signedIn.dbs).toHaveLength(1)
  expect(signedIn.dbs[0]).toMatch(/^barkever-[0-9a-f]{24}$/)
  const held = await page.evaluate(
    (name) =>
      new Promise<number>((done) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => {
          const q = r.result.transaction('notes').objectStore('notes').count()
          q.onsuccess = () => (r.result.close(), done(q.result))
        }
      }),
    signedIn.dbs[0],
  )
  expect(held).toBeGreaterThanOrEqual(50)

  await page.getByTestId('sign-out').click()
  await expect(page).toHaveURL(/\/sign-in/)
  await expect.poll(() => replicas(page)).toEqual({dbs: [], journals: [], owner: false, pages: 0})
  expect(errors).toEqual([])
})

test('a device delete that never answers still signs out, with the owner and journal forgotten', async ({page}) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.deleteDatabase = () => ({}) as IDBOpenDBRequest
  })
  await page.goto('/')
  await page.getByLabel('Email', {exact: true}).fill(ACCOUNT.email)
  await page.getByLabel('Password', {exact: true}).fill(ACCOUNT.password)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect(page.getByTestId('note-row').first()).toBeVisible({timeout: 20_000})
  await page.getByTestId('sign-out').click()
  await expect(page).toHaveURL(/\/sign-in/, {timeout: 15_000})
  await expect.poll(() => replicas(page)).toMatchObject({journals: [], owner: false})
})

test('a database open that never answers says so, and sign-out still works from there', async ({page}) => {
  const seen: string[] = []
  page.on('dialog', (d) => {
    seen.push(d.message())
    void d.accept()
  })
  await page.goto('/')
  await page.getByLabel('Email', {exact: true}).fill(ACCOUNT.email)
  await page.getByLabel('Password', {exact: true}).fill(ACCOUNT.password)
  await page.getByRole('button', {name: 'Sign in', exact: true}).click()
  await expect(page.getByTestId('note-row').first()).toBeVisible({timeout: 20_000})
  await page.addInitScript(() => {
    const real = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (this: IDBFactory, ...a: Parameters<typeof real>) {
      const req = real.apply(this, a)
      if (a[0].startsWith('barkever-')) req.addEventListener = (() => undefined) as typeof req.addEventListener
      return req
    }
  })
  await page.reload()
  await expect(page.getByTestId('stuck-opening')).toContainText('aren’t opening on this device', {timeout: 15_000})
  await page.getByTestId('sign-out').click()
  await expect(page).toHaveURL(/\/sign-in/, {timeout: 20_000})
  expect(seen).toEqual(['Can’t check whether every change has reached Barkpark. Sign out and risk losing them?'])
})
