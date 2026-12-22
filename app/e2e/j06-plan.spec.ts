import {expect, test, type Locator, type Page} from '@playwright/test'
import {lineKey, lineOf, type Spot} from '../src/lib/board'
import type {Block, Item} from '../src/lib/model'
import {barkpark, DATASET, deleteNotes} from './fixtures-cleanup'
import {serverNote} from './devices'
import {publishDocs} from './seed'
import {focusSettled, lineAtCaret} from './caret'
import {printWatchOnFail, watchEditor} from './editor-watch'

test.describe.configure({timeout: 120_000})

const KICKOFF = 'fx-note-00'
const KICKOFF_LINE = lineKey('fx-note-00-t', 3, {text: 'Share the timeline'}, 0)
const TITLE = 'Post office run'
const TASK = 'Buy stamps'
const SUB = 'Ask for a receipt'
const ABOVE = 'Weigh the parcel'
const REMOTE = 'Parcel to Bergen'
const NESTED = 'Buy packing tape'
const FILLER = 40
const created: string[] = []
test.afterAll(() => deleteNotes(created))
test.afterEach(({}, info) => printWatchOnFail(info))

const search = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams)
const opened = (page: Page) => search(page).n
const head = (page: Page) => page.getByTestId('board-head')
const task = (page: Page, text: string) => page.getByTestId('task').filter({hasText: text})
const rowOf = (page: Page, text: string) => task(page, text).locator('..')
const box = (page: Page, text: string) => page.getByRole('checkbox', {name: text, exact: true})
const synced = (page: Page) => expect(page.getByTestId('sync-status')).toHaveText('Synced', {timeout: 30_000})
const editable = (page: Page) => page.getByTestId('canvas').locator('[contenteditable="true"]')
const text = (value: string) => ({type: 'text', value})
const item = (value: string) => ({content: [text(value)], checked: false})
const filler = (id: string): Block[] => Array.from({length: FILLER}, (_, i) => ({id: `${id}-p${i + 1}`, type: 'paragraph', content: [text(`Filler line ${i + 1}`)]}))
const checklist = (id: string, items: Item[]): Block => ({id, type: 'list', task: true, items})
const write = async (mutations: unknown[]) => expect((await barkpark(`/v1/data/mutate/${DATASET}`, {method: 'POST', body: JSON.stringify({mutations})})).ok).toBe(true)
const updateBody = (id: string, body: {blocks: Block[]}) => write([{patch: {id, type: 'note', set: {body}}}])

async function seedNote(id: string, title: string, body: {blocks: Block[]}) {
  created.push(id)
  await publishDocs(DATASET, [{_id: id, _type: 'note', title, notebook: {_type: 'reference', _ref: 'fx-nb-inbox'}, tags: [], links: [], body}])
}

const tally = async (page: Page) => {
  const [, open, done, lists] = (await head(page).innerText()).match(/(\d+) open · (\d+) done · from (\d+) checklist/)!
  return {open: Number(open), done: Number(done), lists: Number(lists)}
}
const tallied = (page: Page, t: {open: number; done: number; lists: number}) => expect(head(page)).toContainText(`${t.open} open · ${t.done} done · from ${t.lists} checklist`)

const spotOf = (line: string | Spot): Spot => (typeof line === 'string' ? lineOf(line)! : line)
const lineAt = (page: Page, line: string | Spot, live = true) => {
  const at = spotOf(line)
  return (live ? page.getByTestId('canvas') : page.getByTestId('body').locator('.blocks')).locator(`[data-bp-id=${JSON.stringify(at.block)}] > li:nth-child(${at.item + 1})`).filter({visible: true})
}
const linkOf = async (l: Locator) => new URL((await l.getAttribute('href'))!, 'http://x').searchParams.get('line')!

const markColour = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(Object.assign(document.createElement('div'), {style: 'background: var(--c-mark)'}))
    const colour = getComputedStyle(probe).backgroundColor
    probe.remove()
    return colour
  })

async function atLine(page: Page, line: string | Spot, live = true) {
  await expect(lineAt(page, line, live)).toHaveCount(1)
  await expect(lineAt(page, line, live)).toBeInViewport()
  await expect(lineAt(page, line, live)).toHaveCSS('background-color', await markColour(page))
}

type LineScrolls = Window & {lineScrolls?: boolean[]}

async function watchLineScrolls(page: Page, line: string) {
  await page.evaluate(({block, item}) => {
    const watched = Object.assign(window, {lineScrolls: [] as boolean[]})
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (options) {
      if (this.parentElement?.getAttribute('data-bp-id') === block && this.parentElement.children.item(item) === this) {
        const {top, bottom} = this.getBoundingClientRect()
        const viewport = this.closest('.ed-scroll')!.getBoundingClientRect()
        watched.lineScrolls.push(top >= viewport.bottom || bottom <= viewport.top)
      }
      scroll.call(this, options)
    }
  }, spotOf(line))
  return () => page.evaluate(() => (window as LineScrolls).lineScrolls)
}

type Stored = {_id: string; body?: {blocks: {type: string; task?: boolean; items?: {checked?: boolean; content?: {value?: string}[]}[]}[]}}

async function checklistOnServer(id: string) {
  const res = await barkpark(`/v1/data/query/${DATASET}/note?perspective=drafts&limit=2&filter[_id][in]=${id},drafts.${id}`)
  const docs = ((await res.json()) as {result: {documents: Stored[]}}).result.documents
  const doc = docs.find((d) => d._id.startsWith('drafts.')) ?? docs[0]
  return (doc?.body?.blocks ?? []).filter((b) => b.type === 'list' && b.task).flatMap((b) => (b.items ?? []).map((it) => `${it.checked ? 'x' : 'o'} ${(it.content ?? []).map((c) => c.value).join('')}`))
}

test('J06 plan: checklist lines form a card, open their note at the marked line, and reflect ticks from the note', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({colorScheme: 'dark'})
  await page.goto('/')
  await expect(page.getByTestId('note-row').first()).toBeVisible({timeout: 30_000})

  await page.getByTestId('side-tasks').click()
  expect(search(page)).toEqual({view: 'tasks'})
  await expect(page.getByTestId('side-tasks')).toHaveClass(/\bon\b/)
  await expect(page.getByTestId('side-all')).not.toHaveClass(/\bon\b/)
  const before = await tally(page)
  await expect(page.getByTestId('side-tasks').locator('.n')).toHaveText(String(before.open))
  await expect(page.getByTestId('board-column').locator('.col-h b')).toHaveText(['Home', 'Inbox', 'Travel', 'Work', 'Meetings', 'Projects'])
  await expect(page.getByTestId('task-card')).toHaveCount(before.lists)
  await expect(rowOf(page, 'Share the timeline')).not.toHaveClass(/\bdone\b/)
  await expect(box(page, 'Share the timeline')).toHaveAttribute('aria-checked', 'false')
  await expect(rowOf(page, 'Draft the sitemap')).toHaveClass(/\bdone\b/)
  await expect(box(page, 'Draft the sitemap')).toHaveAttribute('aria-checked', 'true')
  const home = page.getByTestId('board-column').filter({has: page.locator('.col-h b', {hasText: /^Home$/})})
  const [done, all] = [await home.locator('.tk.done').count(), await home.getByTestId('task').count()]
  const [bar, track] = await Promise.all([home.locator('.prog i'), home.locator('.prog')].map((l) => l.evaluate((e) => e.getBoundingClientRect().width)))
  expect(done * 2).not.toBe(all)
  expect(bar / track).toBeCloseTo(done / all, 2)
  const homeDot = await page.getByTestId('side-notebook').filter({hasText: /^Home/}).locator('.dot').evaluate((e) => getComputedStyle(e).backgroundColor)
  await expect(home.locator('.col-h .dot')).toHaveCSS('background-color', homeDot)
  await expect(home.locator('.prog i')).toHaveCSS('background-color', homeDot)
  await page.screenshot({path: test.info().outputPath('j06-board-dark-1440.png')})

  await task(page, 'Share the timeline').click()
  expect(search(page)).toEqual({n: KICKOFF, line: KICKOFF_LINE})
  await expect(page.getByTestId('title')).toHaveValue('Harbor redesign: kickoff')
  await atLine(page, KICKOFF_LINE)
  await expect(lineAt(page, KICKOFF_LINE).locator('p')).toHaveText('Share the timeline')
  await page.goBack()
  expect(search(page)).toEqual({view: 'tasks'})
  await tallied(page, before)

  await page.keyboard.press('ControlOrMeta+n')
  await expect(page.getByTestId('title')).toBeFocused()
  const id = opened(page)
  created.push(id)
  await page.keyboard.type(TITLE)
  await page.keyboard.press('Enter')
  await expect(editable(page)).toBeFocused()
  for (let i = 1; i <= FILLER; i++) {
    await page.keyboard.type(`Filler line ${i}`)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.type(`[ ] ${TASK}`)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type(SUB)
  await expect(page.getByTestId('canvas').locator('[data-type="taskList"] li p')).toHaveText([TASK, SUB])
  await synced(page)
  await expect.poll(() => checklistOnServer(id), {timeout: 30_000}).toEqual([`o ${TASK}`])

  await page.getByTestId('side-tasks').click()
  await tallied(page, {open: before.open + 2, done: before.done, lists: before.lists + 1})
  const inbox = page.getByTestId('board-column').filter({has: page.locator('.col-h b', {hasText: /^Inbox$/})})
  await expect(inbox.getByTestId('task-card').filter({hasText: TITLE}).getByTestId('task')).toHaveText([new RegExp(TASK), new RegExp(SUB)])
  await expect(rowOf(page, SUB)).toHaveClass(/\bsub\b/)
  await expect(rowOf(page, TASK)).not.toHaveClass(/\bsub\b/)
  await expect(task(page, TASK)).toHaveAccessibleName(TASK)
  await expect(box(page, TASK)).toHaveAttribute('aria-checked', 'false')
  const parentLine = new URL(await task(page, TASK).getAttribute('href') ?? '', 'http://x').searchParams.get('line')
  expect(new URL(await task(page, SUB).getAttribute('href') ?? '', 'http://x').searchParams.get('line')).toBe(parentLine)

  await task(page, TASK).click()
  expect(opened(page)).toBe(id)
  const line = search(page).line
  expect(line).toMatch(/.:0:[0-9a-z]+:0$/)
  await atLine(page, line)
  await page.screenshot({path: test.info().outputPath('j06-at-line-dark-1440.png')})

  await lineAt(page, line).locator('input[type="checkbox"]').first().click()
  await expect(lineAt(page, line)).toHaveAttribute('data-checked', 'true')
  await synced(page)
  await expect.poll(() => checklistOnServer(id), {timeout: 30_000}).toEqual([`x ${TASK}`])
  await page.getByTestId('side-tasks').click()
  await tallied(page, {open: before.open + 1, done: before.done + 1, lists: before.lists + 1})
  await expect(rowOf(page, TASK)).toHaveClass(/\bdone\b/)
  await expect(box(page, TASK)).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('task-card').filter({hasText: TITLE}).getByRole('link', {name: TITLE, exact: true}).click()
  expect(search(page)).toEqual({n: id})
  await page.goBack()
  await task(page, TASK).click()
  expect(search(page)).toEqual({n: id, line})

  await lineAt(page, line).locator('p').first().click({position: {x: 1, y: 4}})
  await page.keyboard.type(ABOVE)
  await expect.poll(() => search(page).line).toBeUndefined()
  await expect(page.getByTestId('line-gone')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('canvas').locator('[data-type="taskList"] li p')).toHaveText([ABOVE, TASK, SUB])
  await expect(page.getByTestId('line-gone')).toHaveCount(0)
  await synced(page)
  await page.getByTestId('side-tasks').click()
  await expect(page.getByTestId('task-card').filter({hasText: TITLE}).getByTestId('task')).toHaveText([new RegExp(ABOVE), new RegExp(TASK), new RegExp(SUB)])
  const fresh = await linkOf(task(page, TASK))
  expect(spotOf(fresh)).toEqual({...spotOf(line), item: 1})
  await task(page, TASK).click()
  await atLine(page, fresh)
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, fresh)
  await expect(lineAt(page, fresh).locator('p').first()).toHaveText(TASK)
  await expect(lineAt(page, line)).not.toHaveCSS('background-color', await markColour(page))
  await page.locator(`[data-testid="note-row"][data-note-id="${KICKOFF}"]`).click()
  expect(search(page)).toEqual({n: KICKOFF})
  expect(errors).toEqual([])
})

test.describe('with the editor blocked', () => {
  test.use({serviceWorkers: 'block'})

  test('J06 with no editor: the marked line in an untitled note comes into view before the editor loads', async ({page}) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const id = `j06-read-only-${Date.now()}`
    const block = `${id}-check`
    await seedNote(id, '', {blocks: [...filler(id), checklist(block, [item(TASK)])]})
    let failEditor!: () => void
    const loading = new Promise<void>((release) => (failEditor = release))
    await page.route('**/editor-files', async (r) => {
      await loading
      await r.fulfill({status: 503, body: 'unavailable'})
    })
    await page.emulateMedia({colorScheme: 'dark'})
    await page.goto('/?view=tasks')
    const card = page.getByTestId('task-card').filter({has: page.locator(`a.card-t[href*="n=${id}"]`)})
    const task = card.getByTestId('task')
    await expect(task).toHaveAccessibleName(TASK, {timeout: 30_000})
    const before = await tally(page)
    const line = lineKey(block, 0, item(TASK), 0)

    try {
      await task.click()
      expect(search(page)).toEqual({n: id, line})
      await expect(page.getByTestId('canvas')).toHaveCount(0)
      await atLine(page, line, false)
      await page.screenshot({path: test.info().outputPath('j06-line-before-editor.png')})
    } finally {
      failEditor()
    }
    await expect(page.getByTestId('body')).toContainText('Read only: the editor could not load')
    await atLine(page, line, false)
    await expect(lineAt(page, line, false).locator(':scope > .li-t')).toHaveText(TASK)

    await page.getByTestId('delete-note').click()
    await expect.poll(() => opened(page)).toBeUndefined()
    await page.getByTestId('side-tasks').click()
    await tallied(page, {open: before.open - 1, done: before.done, lists: before.lists - 1})
    await expect(card).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test('J06 remote: the open link follows a moved line into view, and a deleted checklist leaves the board', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({colorScheme: 'dark'})
  const id = `j06-remote-${Date.now()}`
  const block = 'rl"] , body { display: none } [a="'
  const lower = `${id}-lower`
  const pack = {content: [{type: 'strong', children: [text('Pack')]}, text(' the box')], checked: false}
  const body = (...blocks: Block[]) => ({blocks: [{id: `${id}-p0`, type: 'paragraph', content: [text('Ship it Friday.')]}, ...blocks]})
  const twins = [item('Print the label'), pack, item('Print the label')]
  const update = (next: ReturnType<typeof body>) => updateBody(id, next)
  await seedNote(id, REMOTE, body(checklist(block, twins)))

  await page.goto('/?view=tasks')
  await expect(task(page, 'Print the label')).toHaveCount(2, {timeout: 30_000})
  const twin = task(page, 'Print the label').nth(1)
  const old = await linkOf(twin)
  expect(spotOf(old)).toMatchObject({block, item: 2, nth: 1})
  await twin.click()
  await atLine(page, old)
  await expect(page.locator('body')).toBeVisible()

  const scrolls = await watchLineScrolls(page, old)
  await update(body(...filler(id), checklist(block, twins)))
  await expect(page.getByTestId('canvas')).toContainText('Filler line 40')
  expect(search(page).line).toBe(old)
  await atLine(page, old)
  expect(await scrolls()).toEqual([true])

  await update(body(checklist(block, [item('Find the address'), ...twins])))
  await expect(page.getByTestId('canvas').locator('[data-type="taskList"] li p')).toHaveText(['Find the address', 'Print the label', 'Pack the box', 'Print the label'], {timeout: 15_000})
  expect(search(page).line).toBe(old)
  await atLine(page, {block, item: 3})
  await expect(lineAt(page, old)).not.toHaveCSS('background-color', await markColour(page))

  await page.goBack()
  await expect(page.getByTestId('task-card').filter({hasText: REMOTE}).getByTestId('task')).toHaveText([/Find the address/, /Print the label/, /Pack the box/, /Print the label/])
  const bold = await linkOf(task(page, 'Pack the box'))
  expect(spotOf(bold)).toMatchObject({block, item: 2, nth: 0})
  await task(page, 'Pack the box').click()
  await atLine(page, bold)
  await expect(lineAt(page, bold).locator('p strong')).toHaveText('Pack')

  await update(body(checklist(block, [item('Find the address'), twins[0], twins[2]]), ...filler(id), checklist(lower, [pack])))
  const moved = {block: lower, item: 0}
  await expect(lineAt(page, moved).locator('p strong')).toHaveText('Pack')
  await atLine(page, moved)
  expect(search(page).line).toBe(bold)
  await page.screenshot({path: test.info().outputPath('j06-line-moved.png')})

  await page.goBack()
  const cards = page.getByTestId('task-card').filter({hasText: REMOTE})
  await expect(cards).toHaveCount(2)
  const before = await tally(page)
  await update(body())
  await expect(cards).toHaveCount(0, {timeout: 15_000})
  await tallied(page, {open: before.open - 4, done: before.done, lists: before.lists - 2})

  await page.goto(`/?n=${id}&line=${encodeURIComponent(old)}`)
  await expect(page.getByTestId('title')).toHaveValue(REMOTE, {timeout: 30_000})
  await expect(page.getByTestId('line-gone')).toHaveText('That line has moved or been deleted.')
  await expect(page.getByTestId('body').locator('style')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('J06 remote paste: a paragraph grows above the linked row without moving its block index', async ({page}) => {
  const id = `j06-paste-${Date.now()}`
  const paragraph = {id: `${id}-intro`, type: 'paragraph', content: [text('Notes for the parcel.')]}
  const list = checklist(`${id}-check`, [item(TASK)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  await seedNote(id, REMOTE, {blocks: [paragraph, list]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const scrolls = await watchLineScrolls(page, line)

  const pasted = 'Add the delivery details from the dispatch sheet. '.repeat(180) + 'End of the paste.'
  await updateBody(id, {blocks: [{...paragraph, content: [text(pasted)]}, list]})
  await expect(editable(page)).toContainText('End of the paste.')
  await atLine(page, line)
  expect(await scrolls()).toEqual([true])
})

const afterPaint = (page: Page) => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const readFartherDown = (page: Page) => page.locator('.ed-scroll').evaluate((port) => port.scrollTo({top: port.scrollHeight, behavior: 'instant'}))
const noteScrollTop = (page: Page) => page.locator('.ed-scroll').evaluate((port) => port.scrollTop)
const showLastPixels = (row: Locator) => row.evaluate((el) => {
  const port = el.closest<HTMLElement>('.ed-scroll')!
  port.style.overflowAnchor = 'none'
  port.scrollTop += el.getBoundingClientRect().bottom - port.getBoundingClientRect().top - 8
})

test('J06 remote while editing: blur leaves the view where the user scrolled during a held edit', async ({page}) => {
  const id = `j06-held-${Date.now()}`
  const list = checklist(`${id}-check`, [item(TASK)])
  const elsewhere = checklist(`${id}-other`, [item(SUB)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  const blocks = [list, elsewhere, ...filler(id)]
  await seedNote(id, REMOTE, {blocks})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const caretRow = editable(page).getByText(SUB, {exact: true})
  await caretRow.click()
  await expect.poll(() => lineAtCaret(page)).toBe(SUB)
  await expect(caretRow).toBeInViewport()
  await expect(lineAt(page, line)).toBeInViewport()
  const scrolls = await watchLineScrolls(page, line)

  const above = {id: `${id}-prelude`, type: 'paragraph', content: [text('The parcel arrived early.')]}
  await updateBody(id, {blocks: [above, ...blocks]})
  await expect(page.getByTestId('body').locator('.blocks')).toContainText('The parcel arrived early.')
  await afterPaint(page)
  await expect(editable(page)).not.toContainText('The parcel arrived early.')
  await expect(caretRow).toBeInViewport()
  expect(await scrolls()).toEqual([])
  expect(await lineAtCaret(page)).toBe(SUB)

  await readFartherDown(page)
  await expect(lineAt(page, line)).not.toBeInViewport()
  expect(await lineAtCaret(page)).toBe(SUB)
  await editable(page).blur()
  await expect(editable(page)).toContainText('The parcel arrived early.')
  await afterPaint(page)
  expect(await scrolls()).toEqual([])
  await expect(lineAt(page, line)).not.toBeInViewport()
  await expect(editable(page).getByText('Filler line 35', {exact: true})).toBeInViewport()
  expect(search(page).line).toBe(line)
})

test('J06 remote while reading: a taller paragraph leaves the view below the linked row', async ({page}) => {
  const id = `j06-reading-${Date.now()}`
  const paragraph = {id: `${id}-intro`, type: 'paragraph', content: [text('Notes for the parcel.')]}
  const list = checklist(`${id}-check`, [item(TASK)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  const below = filler(id)
  await seedNote(id, REMOTE, {blocks: [paragraph, list, ...below]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  await readFartherDown(page)
  await expect(lineAt(page, line)).not.toBeInViewport()
  const reading = editable(page).getByText('Filler line 35', {exact: true})
  await expect(reading).toBeInViewport()
  const scrolls = await watchLineScrolls(page, line)

  const expanded = 'Keep the receipt in the parcel folder. '.repeat(20) + 'End of the new paragraph.'
  await updateBody(id, {blocks: [{...paragraph, content: [text(expanded)]}, list, ...below]})
  await expect(editable(page)).toContainText('End of the new paragraph.')
  await afterPaint(page)
  expect(await scrolls()).toEqual([])
  await expect(lineAt(page, line)).not.toBeInViewport()
  await expect(reading).toBeInViewport()
  expect(search(page).line).toBe(line)
})

test('J06 remote with the title focused: a later edit leaves the reader at their new scroll position', async ({page}) => {
  const id = `j06-title-scroll-${Date.now()}`
  const para = {id: `${id}-intro`, type: 'paragraph', content: [text('Notes for the parcel.')]}
  const list = checklist(`${id}-check`, [item(TASK)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  const below = filler(id)
  const body = (first: Block) => ({blocks: [first, list, ...below]})
  await seedNote(id, REMOTE, body(para))
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const scrolls = await watchLineScrolls(page, line)
  const title = page.getByTestId('title')
  await title.focus()

  const pasted = 'Copy the delivery instructions into the parcel folder. '.repeat(180)
  await updateBody(id, body({...para, content: [text(pasted + 'End of the first update.')]}))
  await expect(editable(page)).toContainText('End of the first update.')
  await expect(lineAt(page, line)).not.toBeInViewport()
  await afterPaint(page)
  expect(await scrolls()).toEqual([])

  await page.locator('.ed-scroll').hover()
  await page.mouse.wheel(0, 10_000)
  await expect(editable(page).getByText('Filler line 35', {exact: true})).toBeInViewport()
  await expect(title).toBeFocused()
  await updateBody(id, body({...para, content: [text(pasted + 'More details about the delivery. '.repeat(12) + 'End of the second update.')]}))
  await expect(editable(page)).toContainText('End of the second update.')
  await expect(lineAt(page, line)).not.toBeInViewport()
  await afterPaint(page)
  const beforeBlur = await noteScrollTop(page)
  await title.blur()
  await afterPaint(page)
  expect(await noteScrollTop(page)).toBe(beforeBlur)
  expect(await scrolls()).toEqual([])
  await expect(editable(page).getByText('Filler line 35', {exact: true})).toBeInViewport()
})

test('J06 remote before blur: a second edit keeps the reveal from the first edit', async ({page}) => {
  const id = `j06-title-repeat-${Date.now()}`
  const para = {id: `${id}-intro`, type: 'paragraph', content: [text('Notes for the parcel.')]}
  const list = checklist(`${id}-check`, [item(TASK)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  const below = filler(id)
  await seedNote(id, REMOTE, {blocks: [para, list, ...below]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const scrolls = await watchLineScrolls(page, line)
  const title = page.getByTestId('title')
  await title.focus()
  const before = await noteScrollTop(page)

  const pasted = 'Copy the delivery instructions into the parcel folder. '.repeat(180)
  await updateBody(id, {blocks: [{...para, content: [text(pasted)]}, list, ...below]})
  await expect(lineAt(page, line)).not.toBeInViewport()
  await afterPaint(page)
  expect(await noteScrollTop(page)).toBe(before)

  const second = {id: `${id}-second`, type: 'paragraph', content: [text('The courier updated the address.')]}
  await updateBody(id, {blocks: [{...para, content: [text(pasted)]}, second, list, ...below]})
  await expect(editable(page)).toContainText('The courier updated the address.')
  await afterPaint(page)
  await expect(title).toBeFocused()
  expect(await noteScrollTop(page)).toBe(before)
  expect(await scrolls()).toEqual([])

  await title.blur()
  await expect.poll(() => noteScrollTop(page)).toBeGreaterThan(before)
  await atLine(page, line)
  expect(await scrolls()).toEqual([true])
})

test('J06 remote shrink: a partly visible linked row is revealed when its nested items disappear', async ({page}) => {
  const id = `j06-shrink-${Date.now()}`
  const children = [checklist(`${id}-sub`, Array.from({length: 10}, (_, i) => item(`Packing step ${i + 1}`)))]
  const block = `${id}-check`
  const line = lineKey(block, 0, item(TASK), 0)
  const below = filler(id)
  await seedNote(id, REMOTE, {blocks: [checklist(block, [{...item(TASK), children}]), ...below]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const row = lineAt(page, line)
  await showLastPixels(row)
  const edges = await row.evaluate((el) => {
    const clip = el.closest('.ed-scroll')!.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    return {top: rect.top - clip.top, bottom: rect.bottom - clip.top}
  })
  expect(edges.top).toBeLessThan(0)
  expect(edges.bottom).toBeGreaterThan(0)
  expect(edges.bottom).toBeLessThan(10)
  const offset = () => row.evaluate((el) => el.getBoundingClientRect().top - el.closest('.doc-body')!.getBoundingClientRect().top)
  const beforeOffset = await offset()
  const beforeScroll = await noteScrollTop(page)
  const scrolls = await watchLineScrolls(page, line)

  await updateBody(id, {blocks: [checklist(block, [item(TASK)]), ...below]})
  await expect(editable(page)).not.toContainText('Packing step 10')
  expect(await offset()).toBeCloseTo(beforeOffset, 0)
  await expect.poll(() => noteScrollTop(page)).toBeLessThan(beforeScroll)
  await atLine(page, line)
  expect(await scrolls()).toEqual([true])
})

test('J06 remote before resize: clamping scrollTop keeps a reveal pending until blur', async ({page}) => {
  const width = 1440
  const height = 600
  await page.setViewportSize({width, height})
  const id = `j06-resize-${Date.now()}`
  const children = [checklist(`${id}-sub`, Array.from({length: 10}, (_, i) => item(`Packing step ${i + 1}`)))]
  const block = `${id}-check`
  const line = lineKey(block, 0, item(TASK), 0)
  const below = filler(id)
  await seedNote(id, REMOTE, {blocks: [checklist(block, [{...item(TASK), children}]), ...below]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const row = lineAt(page, line)
  const title = page.getByTestId('title')
  await title.evaluate(el => el.focus({preventScroll: true}))
  await showLastPixels(row)
  await expect(row).toBeInViewport()
  const scrolls = await watchLineScrolls(page, line)

  await updateBody(id, {blocks: [checklist(block, [item(TASK)]), ...below]})
  await expect(editable(page)).not.toContainText('Packing step 10')
  await expect(row).not.toBeInViewport()
  await afterPaint(page)
  expect(await scrolls()).toEqual([])
  const beforeResize = await noteScrollTop(page)
  const remaining = await page.locator('.ed-scroll').evaluate(port => port.scrollHeight - port.clientHeight - port.scrollTop)
  await page.setViewportSize({width, height: height + Math.ceil(remaining) + 80})
  await expect.poll(() => noteScrollTop(page)).toBeLessThan(beforeResize)
  await afterPaint(page)
  await expect(row).not.toBeInViewport()
  await expect(title).toBeFocused()
  const clamped = await noteScrollTop(page)

  await title.blur()
  await expect.poll(() => noteScrollTop(page)).toBeLessThan(clamped)
  await atLine(page, line)
  expect(await scrolls()).toEqual([true])
})

const settledScrollTop = async (page: Page) => {
  let last = Number.NaN
  for (let top = await noteScrollTop(page); top !== last; top = await noteScrollTop(page)) {
    last = top
    await afterPaint(page)
  }
  return last
}

async function armRevealUnderTitle(page: Page, name: string) {
  const id = `j06-${name}-${Date.now()}`
  const para = {id: `${id}-intro`, type: 'paragraph', content: [text('Notes for the parcel.')]}
  const list = checklist(`${id}-check`, [item(TASK)])
  const line = lineKey(list.id, 0, item(TASK), 0)
  const below = filler(id)
  await seedNote(id, REMOTE, {blocks: [para, list, ...below]})
  await page.goto(`/?n=${id}&line=${encodeURIComponent(line)}`)
  await atLine(page, line)
  const scrolls = await watchLineScrolls(page, line)
  const title = page.getByTestId('title')
  await title.focus()
  await expect(title).toBeInViewport()
  const pasted = 'Copy the delivery instructions into the parcel folder. '.repeat(180) + 'End of the paste.'
  await updateBody(id, {blocks: [{...para, content: [text(pasted)]}, list, ...below]})
  await expect(editable(page)).toContainText('End of the paste.')
  await expect(lineAt(page, line)).not.toBeInViewport()
  await afterPaint(page)
  await expect(title).toBeFocused()
  return {line, scrolls, title}
}

test('J06 remote with the title focused: a drag on an overlay scrollbar that moves the note cancels the pending reveal', async ({page}) => {
  await page.setViewportSize({width: 1800, height: 900})
  const {scrolls, title} = await armRevealUnderTitle(page, 'overlay-drag')
  const port = page.locator('.ed-scroll')
  const {x, y} = await port.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const doc = el.querySelector('.doc')!.getBoundingClientRect()
    return {x: (doc.right + box.left + el.clientLeft + el.clientWidth) / 2, y: box.top + el.clientTop + el.clientHeight / 2}
  })
  await port.evaluate((el) => el.addEventListener('mousedown', (event) => event.preventDefault(), {once: true}))
  await page.mouse.move(x, y)
  expect(await page.evaluate(({x, y}) => document.elementFromPoint(x, y)?.className, {x, y})).toBe('ed-scroll')
  await page.mouse.down()
  const dragged = await port.evaluate((el) => {
    el.scrollTop += 400
    return el.scrollTop
  })
  await afterPaint(page)
  await page.mouse.up()
  await expect(title).toBeFocused()
  expect(await noteScrollTop(page)).toBe(dragged)

  await title.blur()
  await afterPaint(page)
  expect(await noteScrollTop(page)).toBe(dragged)
  expect(await scrolls()).toEqual([])
})

test('J06 remote with the title focused: arrow keys that only move the caret leave the reveal pending', async ({page}) => {
  const {line, scrolls, title} = await armRevealUnderTitle(page, 'title-caret')
  const armed = await noteScrollTop(page)
  await title.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 1))
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) await page.keyboard.press(key)
  await afterPaint(page)
  expect(await noteScrollTop(page)).toBe(armed)

  await title.blur()
  await expect.poll(() => noteScrollTop(page)).toBeGreaterThan(armed)
  await atLine(page, line)
  expect(await scrolls()).toEqual([true])
})

test('J06 remote with the title focused: PageDown that scrolls the note cancels the pending reveal', async ({page}) => {
  const {scrolls, title} = await armRevealUnderTitle(page, 'title-page-down')
  const armed = await noteScrollTop(page)
  await page.keyboard.press('PageDown')
  await expect.poll(() => noteScrollTop(page)).toBeGreaterThan(armed)
  const paged = await settledScrollTop(page)
  await expect(title).toBeFocused()

  await title.blur()
  await afterPaint(page)
  expect(await noteScrollTop(page)).toBe(paged)
  expect(await scrolls()).toEqual([])
})

test('J06 on a phone, offline: the board stacks its columns, a line opens marked, Back says Tasks and returns; a deep link opens at its line, one to no line opens the note', async ({page, context}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.emulateMedia({colorScheme: 'dark'})
  await page.setViewportSize({width: 390, height: 844})
  await page.goto(`/?n=${KICKOFF}&line=nowhere:0:abc:0`)
  await expect(page.getByTestId('canvas')).toBeVisible({timeout: 30_000})
  await expect(page.getByTestId('title')).toHaveValue('Harbor redesign: kickoff')
  await expect(page.getByTestId('line-gone')).toBeVisible()
  await page.goto(`/?n=${KICKOFF}&line=${KICKOFF_LINE}`)
  await atLine(page, KICKOFF_LINE)
  await synced(page)

  await page.goto('/?view=tasks')
  await expect(page.getByTestId('board-column').first()).toBeVisible({timeout: 30_000})
  const [a, b] = await page.getByTestId('board-column').evaluateAll((cols) => cols.slice(0, 2).map((c) => c.getBoundingClientRect()))
  expect(b.top).toBeGreaterThan(a.bottom - 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expect(task(page, 'Share the timeline').locator('.go')).toBeHidden()
  await page.screenshot({path: test.info().outputPath('j06-board-dark-390.png'), fullPage: true})

  await context.setOffline(true)
  await expect(page.getByTestId('offline')).toBeVisible({timeout: 15_000})
  await task(page, 'Share the timeline').click()
  expect(search(page)).toEqual({n: KICKOFF, line: KICKOFF_LINE})
  await atLine(page, KICKOFF_LINE)
  await page.screenshot({path: test.info().outputPath('j06-at-line-dark-390.png')})

  const back = page.locator('.editor .mhead .back')
  await expect(back).toHaveText('Tasks')
  await back.click()
  expect(search(page)).toEqual({view: 'tasks'})
  await page.getByRole('button', {name: 'Notebooks', exact: true}).click()
  await expect(page.getByTestId('side-tasks')).toHaveClass(/\bon\b/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', {name: 'Notebooks', exact: true})).toBeFocused()
  await context.setOffline(false)
  expect(errors).toEqual([])
})

test('J06 nested only: an untitled note whose only words sit in a nested checklist line stays when I leave it and reload, and that line is on the board', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await watchEditor(page)
  await page.goto('/')
  await expect(page.getByTestId('new-note').first()).toBeEnabled({timeout: 30_000})
  await page.keyboard.press('n')
  await expect(page.getByTestId('title')).toBeFocused()
  const id = opened(page)
  created.push(id)
  await expect(editable(page)).toBeAttached()
  await page.keyboard.press('Enter')
  await page.keyboard.type('[ ] x')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type(NESTED)
  await expect.poll(() => lineAtCaret(page)).toBe(NESTED)
  await page.keyboard.press('ArrowUp')
  await expect.poll(() => lineAtCaret(page), 'the caret moved up to the parent line').toBe('x')
  await focusSettled(page)
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await expect(page.getByTestId('canvas').locator('[data-type="taskList"] li p')).toHaveText(['', NESTED])
  await expect(page.getByTestId('save-status')).toHaveText('Saved', {timeout: 15_000})
  await synced(page)

  await page.getByTestId('side-tasks').click()
  const card = page.getByTestId('task-card').filter({has: page.locator(`a.card-t[href*="n=${id}"]`)})
  await expect(card.locator('.card-t')).toHaveText('Untitled')
  await expect(card.getByTestId('task')).toHaveText([new RegExp(NESTED)])
  await expect(card.getByTestId('task').locator('..')).toHaveClass(/\bsub\b/)
  await page.reload()
  await expect(card.getByTestId('task')).toHaveText([new RegExp(NESTED)], {timeout: 30_000})
  expect(JSON.stringify((await serverNote(id))?.body?.blocks)).toContain(NESTED)

  const line = await linkOf(card.getByTestId('task'))
  expect(spotOf(line)).toMatchObject({item: 0, nth: 0})
  await card.getByTestId('task').click()
  await atLine(page, line)
  await expect(lineAt(page, line).locator('[data-type="taskList"] li p')).toHaveText(NESTED)
  await page.goto('/')
  await expect(page.locator(`[data-testid="note-row"][data-note-id="${id}"]`)).toHaveCount(1, {timeout: 30_000})
  expect(errors).toEqual([])
})
