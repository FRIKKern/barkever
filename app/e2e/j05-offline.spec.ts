import {expect, test, type Page} from '@playwright/test'
import {canvas, created, deleteFromTrash, device, errorsOf, newNote, replicaHolds, serverNote, synced} from './devices'
import {deleteNotes} from './fixtures-cleanup'

test.afterAll(() => deleteNotes(created))

const row = (page: Page, id: string) => page.getByTestId('note-row').and(page.locator(`[data-note-id="${id}"]`))
async function open(page: Page, id: string) {
  await row(page, id).click()
  await expect(page).toHaveURL((url) => url.searchParams.get('n') === id)
}
const editor = (page: Page) => canvas(page).locator('[contenteditable="true"]')
const pageLink = (page: Page) => canvas(page).locator('[data-wikilink]')

async function pickLink(page: Page, title: string) {
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type(`[[${title}`)
  await expect(page.locator('.bp-wikilink-item').first()).toContainText(title)
  await page.keyboard.press('Enter')
  await expect(pageLink(page).last()).toHaveText(title)
}

async function connections(page: Page, source: string, title?: string) {
  const backlinks = page.getByTestId('linked-from')
  const graph = page.getByTestId('graph-node').and(page.locator(`[data-id="${source}"]`))
  await expect(backlinks).toHaveCount(title ? 1 : 0)
  await expect(graph).toHaveCount(title ? 1 : 0)
  if (title) {
    await expect(backlinks).toContainText(title)
    await expect(graph).toHaveAccessibleName(title)
  }
}

test('J05/J10: offline create, retarget, rename and delete keep backlinks and graph in step on both devices', async ({page: local, browser, baseURL}) => {
  const remote = await device(browser, baseURL!)
  try {
    const first = await newNote(local, 'West pier offline', 'West.')
    const second = await newNote(local, 'East pier offline', 'East.')
    await synced(local)
    await remote.goto(`/?n=${first}`)
    await expect(remote.getByTestId('title')).toHaveValue('West pier offline')

    await local.context().setOffline(true)
    await local.getByTestId('new-note').first().click()
    const title = local.getByTestId('title')
    await expect(title).toBeFocused()
    const source = new URL(local.url()).searchParams.get('n')!
    created.push(source)
    await title.fill('Pier log')
    await title.press('Enter')
    await pickLink(local, 'West pier offline')
    await pageLink(local).click()
    await expect(local).toHaveURL((url) => url.searchParams.get('n') === first)
    await connections(local, source, 'Pier log')
    await connections(remote, source)
    expect(await serverNote(source)).toBeUndefined()

    const reconnect = async (verified: () => Promise<void>) => {
      const start = Date.now()
      await local.context().setOffline(false)
      await verified()
      await synced(local)
      expect(Date.now() - start, 'local outbox and remote connections converge').toBeLessThan(10_000)
    }
    await reconnect(() => connections(remote, source, 'Pier log'))

    await local.context().setOffline(true)
    await open(local, source)
    await title.fill('Renamed pier log')
    await title.press('Enter')
    await local.keyboard.press('ControlOrMeta+a')
    await local.keyboard.insertText('Head to ')
    await pickLink(local, 'East pier offline')
    await open(local, first)
    await connections(local, source)
    await open(local, second)
    await connections(local, source, 'Renamed pier log')
    await reconnect(async () => {
      await connections(remote, source)
      await open(remote, second)
      await connections(remote, source, 'Renamed pier log')
      await expect(remote.getByTestId('linked-from')).toContainText('Head to East pier offline')
    })

    await local.context().setOffline(true)
    await open(local, source)
    await local.getByTestId('delete-note').click()
    await expect(row(local, source)).toHaveCount(0)
    await open(local, second)
    await connections(local, source)
    await deleteFromTrash(local, source)
    await reconnect(() => connections(remote, source))
    expect(await serverNote(source)).toBeUndefined()
    await remote.reload()
    await expect(remote.getByTestId('title')).toHaveValue('East pier offline')
    await connections(remote, source)
  } finally {
    await remote.context().close()
  }
})

test('J05/J10: conflicting offline edits keep live wiki links in both versions after a target rename', async ({page: a, browser, baseURL}, info) => {
  const b = await device(browser, baseURL!)
  const errors = [errorsOf(a), errorsOf(b)]
  try {
    const shared = await newNote(a, 'Beacon schedule', 'Starts at dusk.')
    const local = await newNote(a, 'North beacon', 'North.')
    const remote = await newNote(a, 'South beacon', 'South.')
    const source = await newNote(a, 'Beacon patrol', 'Read ')
    await pickLink(a, 'Beacon schedule')
    await synced(a)
    await b.goto(`/?n=${source}`)
    await expect(pageLink(b)).toHaveText('Beacon schedule')
    await Promise.all([a, b].map((p) => p.context().setOffline(true)))

    for (const [page, direction, target, id] of [[a, 'Northbound', 'North beacon', local], [b, 'Southbound', 'South beacon', remote]] as const) {
      const title = page.getByTestId('title')
      await title.press('Enter')
      await page.keyboard.press('End')
      await page.keyboard.type(` ${direction} via `)
      await pickLink(page, target)
      await replicaHolds(page, source, `"docId":"${id}"`)
      await expect(page.getByTestId('save-status')).toHaveText('Offline · saved on this device')
    }

    const start = Date.now()
    await b.context().setOffline(false)
    await synced(b)
    await a.context().setOffline(false)
    await synced(a)
    for (const page of [a, b]) await expect(page.getByTestId('conflict')).toBeVisible()
    expect(Date.now() - start, 'both writers see the conflict and drain their outboxes').toBeLessThan(10_000)

    await open(b, shared)
    await b.getByTestId('title').fill('Beacon timetable')
    await synced(b)

    const view = a.getByTestId('conflict')
    await view.locator('summary').first().click()
    const main = view.getByTestId('conflict-mine')
    const kept = view.getByTestId('conflict-other').filter({visible: true})
    await expect(main).toContainText('Northbound')
    await expect(kept).toContainText('Southbound')
    for (const [column, name, id] of [[main, 'North beacon', local], [kept, 'South beacon', remote]] as const) {
      await expect(column.getByRole('link', {name: 'Beacon timetable', exact: true})).toHaveAttribute('href', new RegExp(`n=${shared}`))
      await expect(column.getByRole('link', {name, exact: true})).toHaveAttribute('href', new RegExp(`n=${id}`))
    }
    await view.screenshot({path: info.outputPath('j05-j10-linked-conflict.png')})
    await b.getByTestId('delete-note').click()
    for (const column of [main, kept]) await expect(column.locator('.wl.missing')).toHaveText('Beacon schedule')
    await b.getByTestId('trash-undo').click()
    for (const column of [main, kept]) await expect(column.getByRole('link', {name: 'Beacon timetable', exact: true})).toBeVisible()

    await kept.getByRole('link', {name: 'South beacon', exact: true}).click()
    await expect(a).toHaveURL((url) => url.searchParams.get('n') === remote)
    await connections(a, source)
    await open(a, source)
    await view.locator('summary').first().click()
    await kept.getByTestId('keep-version').click()
    await synced(a)
    await open(a, local)
    await connections(a, source)
    await open(b, remote)
    await connections(b, source, 'Beacon patrol')
    expect(errors.flat()).toEqual([])
  } finally {
    await b.context().close()
  }
})
