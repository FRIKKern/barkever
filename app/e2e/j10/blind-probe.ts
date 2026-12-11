import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium, expect, type Page} from '@playwright/test'
import {blindFixture} from './blind-fixture.ts'
import {blockText, type Conflict} from '../../src/lib/model.ts'
import type {NoteDoc} from '../../src/replica/note.ts'
import {sign, writerOf} from '../../src/replica/sign.ts'
import {seal} from '../../src/server/seal.ts'
import {assertBrowserAllowed} from '../../../scripts/no-browser.mjs'

const PROBES = ['R3', 'R3b', 'two tabs', 'reload', 'switch note', 'body', 'tags', 'notebook', 'restore', 'R8', 'signed successor', 'late blind'] as const
type Probe = typeof PROBES[number]
const expected: Record<string, Probe[]> = {
  window: PROBES.filter((p) => p !== 'signed successor' && p !== 'late blind'),
  signed: PROBES.filter((p) => p !== 'restore'),
}
const mode = process.argv[2] ?? 'signed'
const repeats = Number(process.argv[3] ?? 5)
const selected = process.argv[4] as Probe | undefined
assert.ok(mode in expected && Number.isInteger(repeats) && repeats > 0 && (!selected || PROBES.includes(selected)))
assertBrowserAllowed()

const SECRET = randomBytes(32).toString('base64url')
const TITLE = 'My complete title'
const REMOTE = 'Remote title'
const WORDS = 'My complete words'
const NOTE_URL = '/?n=edited'
const TAG = 'my-tag'
const text = (n: NoteDoc | Conflict) => n.body?.blocks?.map(blockText).join(' ')
const keeps = (n: NoteDoc, part: string, value: (n: NoteDoc | Conflict) => boolean) =>
  value(n) || !!n.conflicts?.some((c) => c.clash.includes(part) && value(c))

const local = (page: Page) => page.evaluate(async () => {
  const owner = localStorage.getItem('barkever-owner')
  if (!owner) return null
  const open = indexedDB.open(JSON.parse(owner).replica)
  const db = await new Promise<IDBDatabase>((done, fail) => ((open.onsuccess = () => done(open.result)), (open.onerror = () => fail(open.error))))
  const tx = db.transaction(['notes', 'outbox'])
  const read = (store: string) => {
    const req = tx.objectStore(store).get('edited')
    return new Promise((done, fail) => ((req.onsuccess = () => done(req.result)), (req.onerror = () => fail(req.error))))
  }
  try {
    const [note, pending] = await Promise.all([read('notes'), read('outbox')])
    return {note: note as NoteDoc | undefined, pending: !!pending}
  } finally {
    db.close()
  }
})

const fixture = await blindFixture()
const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '0'], {
  cwd: new URL('../../', import.meta.url),
  env: {...process.env, BARKPARK_URL: fixture.url, BARKPARK_DATASET: 'j10-blind-fixture', BARKEVER_SESSION_SECRET: SECRET, BARKEVER_SHARED_TOKEN: '0'},
  stdio: ['ignore', 'pipe', 'inherit'],
})
let origin = ''
app.stdout.on('data', (chunk) => { origin ||= String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] ?? '' })
let browser
try {
  await expect.poll(() => origin, {timeout: 20_000}).toMatch(/^http:/)
  browser = await chromium.launch({channel: 'chrome'})
  const counts = new Map<Probe, number>()
  for (const probe of selected ? [selected] : PROBES) {
    for (let trial = 0; trial < repeats; trial++) {
      const backend = fixture.reset()
      const context = await browser.newContext({baseURL: origin, serviceWorkers: 'block'})
      const session = seal({email: 'j10@example.invalid', token: 'fixture-session', exp: Math.floor(Date.now() / 1000) + 3600}, SECRET)
      await context.addCookies([{name: 'bk_session', value: session, url: origin}])
      try {
        const page = await context.newPage()
        await page.goto(NOTE_URL)
        const title = page.getByTestId('title')
        await expect(title).toHaveValue('Base title', {timeout: 15_000})
        const acked = async (changed: (n: NoteDoc) => boolean) => {
          await expect.poll(async () => {
            const r = await local(page)
            return r?.note?._rev === backend.doc._rev && !r?.pending && !!writerOf(backend.doc) && changed(backend.doc)
          }, {intervals: [10, 20, 40], timeout: 10_000}).toBe(true)
        }
        let old = backend.doc
        let changed = (n: NoteDoc | Conflict) => n.title === TITLE
        if (probe === 'restore') {
          await title.fill('Older signed title')
          await acked((n) => n.title === 'Older signed title')
          old = backend.doc
        }
        if (probe === 'body') {
          changed = (n) => text(n) === `Base words ${WORDS}`
          await page.getByTestId('canvas').getByText('Base words', {exact: true}).click({timeout: 15_000})
          await page.keyboard.press('End')
          await page.keyboard.insertText(` ${WORDS}`)
        } else if (probe === 'tags') {
          changed = (n) => n.tags?.includes(TAG) === true
          await page.getByTestId('tag-add').fill(TAG)
          await page.getByTestId('tag-add').press('Enter')
        } else if (probe === 'notebook') {
          changed = (n) => n.notebook?._ref === 'home'
          await page.getByTestId('notebook-pick').selectOption('home')
        } else if (probe === 'two tabs') {
          await title.fill('First tab title')
          await acked((n) => n.title === 'First tab title')
          const second = await context.newPage()
          await second.goto(NOTE_URL)
          await expect(second.getByTestId('title')).toHaveValue('First tab title')
          await second.getByTestId('title').fill(TITLE)
        } else {
          await title.fill(TITLE)
        }
        const entered = Date.now()
        await acked(changed)
        await sleep(probe === 'late blind' ? 5300 : 140)
        const remoteTitle = (n: NoteDoc) => ({...n, title: REMOTE})
        if (probe === 'body') backend.raw((n) => ({...n, body: fixture.body('Remote words')}))
        else if (probe === 'tags') backend.raw((n) => ({...n, tags: ['remote-tag']}))
        else if (probe === 'notebook') backend.raw((n) => ({...n, notebook: fixture.ref('work')}))
        else if (probe === 'restore') backend.raw(() => old)
        else if (probe === 'R8') backend.raw((n) => ({...remoteTitle(n), body: fixture.body('Remote words')}))
        else if (probe === 'signed successor') {
          const {title, by} = sign(remoteTitle(backend.doc), 'other-device')
          assert.equal(backend.mutate([{patch: {id: 'edited', set: {title, by}, ifRevisionID: backend.doc._rev}}], 'other-device').status, 200)
        } else backend.raw(remoteTitle)

        if (probe === 'reload') {
          const reload = page.reload({waitUntil: 'commit'})
          assert.ok(Date.now() - entered < 1000, 'reload begins inside the title hold')
          await reload
        } else if (probe === 'switch note') {
          await page.getByTestId('note-row').filter({hasText: 'Other note'}).click()
          assert.ok(Date.now() - entered < 1000, 'switch occurs inside the title hold')
          await expect(title).toHaveValue('Other note')
          await page.getByTestId('note-row').and(page.locator('[data-note-id=edited]')).click()
        } else if (probe === 'R3b' || probe === 'R8') {
          const overwritten = backend.doc._rev!
          await expect.poll(async () => Number((await local(page))?.note?._rev?.slice(1)), {intervals: [10, 20], timeout: 3000}).toBeGreaterThanOrEqual(Number(overwritten.slice(1)))
          await expect(title).toHaveValue(TITLE, {timeout: 300})
          assert.ok(Date.now() - entered < 1000, 'typing resumes inside the title hold')
          const suffix = probe === 'R8' ? 'abcdefghijklmnop' : '!'
          await title.press('End')
          await page.keyboard.insertText(suffix)
          changed = (n) => n.title === TITLE + suffix
        }
        const part = probe === 'body' ? 'body:p1' : probe === 'tags' || probe === 'notebook' ? probe : 'title'
        if (probe === 'signed successor') {
          await expect(title).toHaveValue(REMOTE, {timeout: 5000})
          await expect.poll(async () => !(await local(page))?.pending).toBe(true)
          if (!keeps(backend.doc, part, changed)) counts.set(probe, (counts.get(probe) ?? 0) + 1)
        } else {
          const both = () => keeps(backend.doc, part, changed) && (
            probe === 'R8' ? text(backend.doc) === 'Remote words' && keeps(backend.doc, 'title', (n) => n.title === REMOTE)
              : probe === 'R3b' ? keeps(backend.doc, 'title', (n) => n.title === REMOTE)
              : true)
          await expect.poll(async () => {
            const r = await local(page)
            return r?.note?._rev === backend.doc._rev && !r?.pending
          }, {timeout: 10_000}).toBe(true)
          if (both()) counts.set(probe, (counts.get(probe) ?? 0) + 1)
        }
      } finally {
        await context.close()
      }
    }
    console.log(`${mode} ${probe}: ${counts.get(probe) ?? 0}/${repeats}`)
  }
  for (const probe of selected ? [selected] : PROBES) {
    assert.equal(counts.get(probe) ?? 0, expected[mode].includes(probe) ? repeats : 0, `${mode}: ${probe}`)
  }
} finally {
  await browser?.close()
  if (app.exitCode === null && app.signalCode === null) {
    const stopped = once(app, 'exit')
    app.kill()
    await stopped
  }
  await fixture.close()
}
