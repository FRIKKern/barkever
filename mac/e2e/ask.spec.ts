import {expect, test, type Page} from '@playwright/test'
import {readFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {barkpark, DATASET} from '../../app/e2e/fixtures-cleanup.ts'
import {fakeBin} from '../src/ai/fakes.ts'
import {keepScreenshotOnFailure} from './failure-shot.ts'
import {launchPlain, quitAll, signIn} from './launch.ts'
import {dropProfilesAfter, profile} from './profiles.ts'

test.afterAll(() => dropProfilesAfter(quitAll))
test.afterEach(({}, info) => keepScreenshotOnFailure(info))

const ask = async (page: Page, question: string) => {
  await page.getByLabel('Ask about your notes', {exact: true}).fill(question)
  await page.keyboard.press('Enter')
}

const noteRevisions = async () => {
  const res = await barkpark(`/v1/data/query/${DATASET}/note?perspective=drafts&order=_id:asc&limit=1000&fields=_none`)
  expect(res.ok).toBe(true)
  const {result} = (await res.json()) as {result: {documents: {_id: string; _rev: string}[]}}
  return result.documents.map(({_id, _rev}) => ({_id, _rev}))
}

test('J07 in the Mac app: the bridge runs fake claude, falls back to fake codex, cites, counts the budget, sends nothing without a match', async ({}, info) => {
  const fake = fakeBin()
  const data = profile()
  const run = await launchPlain(data, 'mock', {fake, overrides: {ANTHROPIC_API_KEY: 'e2e-not-a-key', OPENAI_API_KEY: 'e2e-not-a-key', CLAUDECODE: '1'}})
  const {page} = run
  await signIn(page)
  // Hosted macos-15 holds the 1280-wide window to 1024, under the 1180 px rail breakpoint (app/src/styles/mobile.css).
  // Open the rail as its own toggle would (barkever.rail), so the Ask tab shows at any width.
  await page.evaluate(() => localStorage.setItem('barkever.rail', 'open'))
  await page.emulateMedia({colorScheme: 'dark'})
  await page.goto(`${new URL(page.url()).origin}/?n=fx-note-10`)
  await page.getByTestId('ask-tab').click()
  const before = await noteRevisions()
  expect(before.length).toBeGreaterThan(0)

  await ask(page, 'What did we decide about the carousel?')
  await expect(page.getByTestId('ask-meta')).toHaveText('Read 3 notes · fake-sonnet · your login · ≈ $0.002', {timeout: 30_000})
  await expect(page.getByTestId('ask-source')).toHaveCount(3)
  const [first] = fake.calls()
  expect(first.cli).toBe('claude')
  expect(first.prompt).toMatch(/^Question: What did we decide about the carousel\?\n\n<notes>\n/)
  expect(first.env.filter((k) => /KEY|TOKEN|CLAUDECODE/.test(k))).toEqual([])
  const cited = page.getByTestId('ask-answer').first()
  const titles = await cited.getByTestId('ask-source').evaluateAll((els) => els.map((e) => e.querySelector('.t')!.textContent!.replace(/^\d+/, '')))
  expect(new Set(titles).size).toBe(3)
  await expect(cited.getByTestId('ask-cite')).toHaveCount(titles.length)
  for (const [i, title] of titles.entries()) {
    await cited.getByTestId('ask-cite').nth(i).click()
    await expect(page.getByTestId('title')).toHaveValue(title)
  }

  await ask(page, 'When is the zebra xylophone recital?')
  await expect(page.getByTestId('ask-answer').last()).toContainText('nothing was sent')
  expect(fake.calls()).toHaveLength(1)

  const sources = [
    {id: 'fx-note-10', title: 'Weekly sync, week 41', quote: 'Decision: drop the carousel.'},
    {id: 'fx-note-02', title: 'Harbor redesign: wireframes', quote: 'Round two dropped the carousel.'},
  ]
  const citations = sources.map(({id, quote}) => ({id, quote}))
  fake.behave({
    claude: {reply: {found: true, answer: 'We agreed to drop the carousel [1]. Round two removed it.', citations: citations.slice(0, 1)}},
    codex: {reply: {found: true, answer: 'We agreed to drop the carousel [1]. Round two removed it [2].', citations}},
  })
  await ask(page, 'carousel')
  const fallback = page.getByTestId('ask-answer').last()
  await expect(fallback.getByTestId('ask-meta')).toHaveText('Read 2 notes · codex · your login · 750 tokens', {timeout: 30_000})
  await expect(fallback.locator('p')).toHaveText('We agreed to drop the carousel 1. Round two removed it 2.')
  await expect(fallback.getByTestId('ask-cite')).toHaveCount(sources.length)
  await expect(fallback.getByTestId('ask-source')).toHaveText(sources.map(({title, quote}, i) => `${i + 1}${title}“${quote}”`))
  expect(fake.calls().map((c) => c.cli)).toEqual(['claude', 'claude', 'codex'])
  await expect(fallback.getByTestId('ask-meta')).toBeInViewport()
  await page.screenshot({path: info.outputPath('j07-ask-mac-dark.png'), animations: 'disabled'})

  for (const [i, {id, title, quote}] of sources.entries()) {
    const inline = fallback.getByTestId('ask-cite').nth(i)
    await expect(inline).toHaveAttribute('href', `/?n=${id}`)
    await expect(fallback.getByTestId('ask-source').nth(i)).toHaveAttribute('href', `/?n=${id}`)
    await inline.click()
    await expect(page.getByTestId('title')).toHaveValue(title)
    await expect(page.getByTestId('body')).toContainText(quote)
  }
  expect(await noteRevisions()).toEqual(before)
  expect(JSON.parse(readFileSync(join(data, 'ai-budget.json'), 'utf8')).tokens).toBe(2750)

  fake.behave({})
  const direct = () => page.evaluate(() => (window as unknown as {barkever: {ask(r: unknown): Promise<unknown>}}).barkever.ask({question: 'carousel', notes: [{id: 'fx-note-02', title: 'Harbor redesign: wireframes', text: 'Round two dropped the carousel.'}]}))
  const calls = fake.calls().length
  await page.getByTestId('ai-switch').uncheck()
  await expect(page.getByTestId('ai-off')).toHaveText('AI is off. Nothing leaves this Mac.')
  await expect(page.getByLabel('Ask about your notes')).toHaveCount(0)
  expect(await direct()).toEqual({error: 'AI is off. Nothing leaves this Mac.'})
  rmSync(join(data, 'ai-switch.json'))
  await page.reload()
  await page.getByTestId('ask-tab').click()
  await expect(page.getByTestId('ai-off')).toHaveText('AI is off. Nothing leaves this Mac.')
  expect(await direct()).toEqual({error: 'AI is off. Nothing leaves this Mac.'})
  expect(fake.calls()).toHaveLength(calls)
  await page.getByTestId('ai-switch').check()
  await expect(page.getByLabel('Ask about your notes', {exact: true})).toBeVisible()
  expect(await direct()).toMatchObject({found: true, provider: 'claude'})
  expect(fake.calls()).toHaveLength(calls + 1)
  await run.quit()
})
