import assert from 'node:assert/strict'
import {chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {seal} from './seal.ts'
import {FILE, openSignedOut, SKEW_S} from './signed-out.ts'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
  load(url, context, next) {
    const loaded = next(url, context)
    return /\/server\/session\.ts(\?|$)/.test(url) ? {...loaded, source: String(loaded.source).replaceAll(/import\.meta\.env\.(DEV|PROD)/g, 'false')} : loaded
  },
})
type SessionModule = typeof import('./session.ts')
let boots = 0
const boot = (): Promise<SessionModule> => import(`./session.ts?boot=${++boots}`)

const SECRET = 's'.repeat(32)
const MAX_AGE = 60 * 60 * 24 * 30
const TOKEN = 'fixture-barkpark-token-0001'
const EMAIL = 'alice@example.invalid'
const COOKIE = 'bk_session'
const now = () => Math.floor(Date.now() / 1000)
const sealed = (exp = now() + MAX_AGE - 60, kind?: 'app') => seal({email: EMAIL, token: TOKEN, exp, ...(kind && {kind})}, SECRET)

type Call = string
type Upstream = (path: string, init: RequestInit) => Promise<Response>

function world(t: TestContext, upstream: Upstream = async () => new Response(null, {status: 204})) {
  const dir = mkdtempSync(join(tmpdir(), 'signed-out-'))
  const prior = process.env
  process.env = {BARKPARK_URL: 'https://barkpark.invalid', BARKPARK_DATASET: 'notes', BARKEVER_SESSION_SECRET: SECRET, BARKEVER_DATA_DIR: dir}
  const calls: Call[] = []
  const logged: string[] = []
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname
    calls.push(`${init.method ?? 'GET'} ${path}`)
    return upstream(path, init)
  })
  for (const level of ['log', 'info', 'warn', 'error'] as const) t.mock.method(console, level, (...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  t.after(() => {
    process.env = prior
    rmSync(dir, {recursive: true, force: true})
  })
  return {dir, calls, logged}
}

const run = (fn: () => Promise<unknown>, cookie?: string) =>
  requestHandler(async () => Response.json((await fn()) ?? null))(new Request('https://barkever.invalid', {method: 'POST', headers: cookie ? {cookie: `${COOKIE}=${cookie}`} : {}}), undefined)
const who = async (s: SessionModule, cookie: string) => (await (await run(s.whoAmI, cookie)).json()) as {email: string} | null
const setCookie = (res: Response) => res.headers.getSetCookie().map((c) => /^bk_session=([^;]*)/.exec(c)?.[1]).find((v) => v !== undefined)

function noSecrets(text: string, ...cookies: string[]) {
  assert.doesNotMatch(text, new RegExp(TOKEN))
  assert.doesNotMatch(text, /alice|example\.invalid/)
  for (const cookie of cookies) assert.equal(text.includes(cookie), false, 'a sealed cookie leaked')
}

for (const kind of [undefined, 'app'] as const) {
  test(`a ${kind ?? 'password'} sign-out refuses the old cookie at once while Barkpark hangs, and asks Barkpark nothing for it`, async (t) => {
    let reached = () => {}
    const atBarkpark = new Promise<void>((done) => (reached = done))
    let release = () => {}
    const hung = new Promise<Response>((done) => (release = () => done(new Response(null, {status: 204}))))
    const {calls, logged} = world(t, async () => (reached(), hung))
    const s = await boot()
    const cookie = sealed(undefined, kind)
    const out = run(s.signOut, cookie)
    await atBarkpark
    assert.equal(calls.length, 1)
    assert.equal(await who(s, cookie), null)
    assert.equal(await (await run(async () => s.sessionToken() ?? null, cookie)).json(), null)
    assert.equal(calls.length, 1, 'a signed-out cookie reached Barkpark')
    release()
    assert.equal(setCookie(await out), '')
    noSecrets(logged.join('\n'), cookie)
  })
}

test('a signed-out cookie stays refused after the server restarts, without a call to Barkpark', async (t) => {
  const {dir, calls, logged} = world(t)
  const cookie = sealed()
  await run((await boot()).signOut, cookie)
  assert.deepEqual(calls, ['DELETE /v1/auth/logout'])
  const restarted = await boot()
  assert.equal(await who(restarted, cookie), null)
  assert.deepEqual(calls, ['DELETE /v1/auth/logout'])
  assert.equal((await who(restarted, sealed()))?.email, EMAIL)
  assert.equal(statSync(join(dir, FILE)).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(dir), [FILE])
  noSecrets(readFileSync(join(dir, FILE), 'utf8') + logged.join('\n'), cookie)
})

test('signing in again after a sign-out gives a new cookie that is not refused, even when Barkpark hands back the same token', async (t) => {
  const {logged} = world(t, async (path) => (path === '/v1/auth/login' ? Response.json({token: TOKEN, user: {email: EMAIL}}) : new Response(null, {status: 204})))
  const s = await boot()
  const signIn = () => s.signIn({email: EMAIL, password: 'fixture-password'})
  const first = setCookie(await run(signIn))!
  assert.equal((await who(s, first))?.email, EMAIL)
  await run(s.signOut, first)
  assert.equal(await who(s, first), null)
  const second = setCookie(await run(signIn))!
  assert.notEqual(second, first)
  assert.equal((await who(s, second))?.email, EMAIL)
  assert.equal((await who(await boot(), second))?.email, EMAIL)
  assert.equal(await who(await boot(), first), null)
  noSecrets(logged.join('\n'), first, second)
})

test('a Barkpark that refuses or fails the sign-out still leaves the cookie refused and deleted here', async (t) => {
  for (const [kind, answer] of [[undefined, async () => new Response(null, {status: 500})], ['app', async () => Promise.reject(new TypeError('fetch failed'))]] as const) {
    await t.test(kind ?? 'password', async (t) => {
      const {calls} = world(t, answer)
      const cookie = sealed(undefined, kind)
      const res = await run((await boot()).signOut, cookie)
      assert.equal(setCookie(res), '')
      assert.equal(await who(await boot(), cookie), null)
      assert.equal(calls.length, 1)
    })
  }
})

test('entries leave the list when their cookie expires: on load, and on the periodic sweep', (t) => {
  const {dir} = world(t)
  let clock = 1_000_000_000_000
  const at = () => clock
  const list = openSignedOut(dir, MAX_AGE, at)
  const soon = clock / 1000 + 60
  const later = clock / 1000 + MAX_AGE
  list.add('v1.soon', soon)
  list.add('v1.later', later)
  const saved = () => Object.keys(JSON.parse(readFileSync(join(dir, FILE), 'utf8')).hashes).length
  assert.equal(saved(), 2)
  clock += 61_000
  const reloaded = openSignedOut(dir, MAX_AGE, at)
  assert.equal(saved(), 1)
  assert.equal(reloaded.refuses('v1.later', later), true)
  clock += MAX_AGE * 1000
  reloaded.prune()
  assert.equal(saved(), 0)
  list.add('v1.expired', clock / 1000 - 1)
  assert.equal(list.refuses('v1.expired', clock / 1000 - 1), false)
})

test('past the cap the oldest entries give way to a cutoff, so nothing listed is ever accepted again', (t) => {
  const {dir, logged} = world(t)
  const clock = () => 1_000_000_000_000
  const base = 1_000_000_000
  const list = openSignedOut(dir, MAX_AGE, clock, 3)
  for (const n of [1, 2, 3, 4, 5]) list.add(`v1.cookie-${n}`, base + n * 100)
  for (const n of [1, 2, 3, 4, 5]) assert.equal(list.refuses(`v1.cookie-${n}`, base + n * 100), true, `cookie ${n}`)
  assert.equal(list.refuses('v1.never-listed', base + 1000), false)
  const saved = JSON.parse(readFileSync(join(dir, FILE), 'utf8'))
  assert.ok(Object.keys(saved.hashes).length <= 3)
  assert.equal(openSignedOut(dir, MAX_AGE, clock, 3).refuses('v1.cookie-1', base + 100), true)
  assert.ok(logged.some((line) => /passed 3 entries/.test(line)))
})

for (const [what, spoil] of [
  ['corrupt', (file: string) => writeFileSync(file, '{"v":1,"before":0,"hashes":{"x":')],
  ['of another shape', (file: string) => writeFileSync(file, '{"v":1,"before":0,"hashes":["v1.cookie"]}')],
  ['unreadable', (file: string) => (writeFileSync(file, '{"v":1,"before":0,"hashes":{}}'), chmodSync(file, 0o000))],
] as const) {
  test(`a signed-out list that is ${what} fails closed: every earlier cookie is refused, a new sign-in works, and nothing crashes`, async (t) => {
    const {dir, calls, logged} = world(t)
    const file = join(dir, FILE)
    spoil(file)
    const earlier = sealed()
    const s = await boot()
    assert.equal(await who(s, earlier), null)
    assert.deepEqual(calls, [])
    assert.ok(logged.some((line) => /signed-out list could not be read \((SyntaxError|EACCES)\)/.test(line)), logged.join('\n'))
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(await who(await boot(), earlier), null)
    const fresh = openSignedOut(dir, MAX_AGE, () => Date.now() + 2000)
    assert.equal(fresh.refuses('v1.issued-after', Math.floor((Date.now() + 2000) / 1000) + MAX_AGE), false)
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), earlier)
  })
}

for (const when of ['at server start', 'only at the first sign-in'] as const) {
  test(`with a corrupt signed-out list opened ${when}, a sign-in as the first request after a restart gives a cookie that is accepted next`, async (t) => {
    const {dir, logged} = world(t, async (path) => (path === '/v1/auth/login' ? Response.json({token: TOKEN, user: {email: EMAIL}}) : new Response(null, {status: 204})))
    const file = join(dir, FILE)
    writeFileSync(file, '{"v":1,"before":0,"hashes":{"x":')
    const earlier = sealed()
    if (when !== 'at server start') delete process.env.BARKEVER_DATA_DIR
    const s = await boot()
    assert.equal(logged.some((l) => /could not be read/.test(l)), when === 'at server start', 'the list is opened at server start only when the data dir is set then')
    process.env.BARKEVER_DATA_DIR = dir
    const fresh = setCookie(await run(() => s.signIn({email: EMAIL, password: 'fixture-password'})))!
    assert.ok(fresh)
    assert.equal((await who(s, fresh))?.email, EMAIL)
    assert.equal(await who(s, earlier), null)
    const restarted = await boot()
    assert.equal((await who(restarted, fresh))?.email, EMAIL)
    assert.equal(await who(restarted, earlier), null)
    assert.ok(logged.some((line) => /signed-out list could not be read \(SyntaxError\)/.test(line)), logged.join('\n'))
    assert.equal(statSync(file).mode & 0o777, 0o600)
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), earlier, fresh)
  })
}

const signsIn: Upstream = async (path) => (path === '/v1/auth/login' ? Response.json({token: TOKEN, user: {email: EMAIL}}) : new Response(null, {status: 204}))
const FROZEN = Date.UTC(2026, 11, 13, 12)
const DAY_MS = 24 * 60 * 60 * 1000
const iso = (seconds: number) => new Date(seconds * 1000).toISOString()
const savedCutoff = (file: string) => iso(JSON.parse(readFileSync(file, 'utf8')).before)
const clampLines = (logged: string[]) => logged.filter((line) => /ahead of this server's clock/.test(line))
const refusedLines = (logged: string[]) => logged.filter((line) => /refused by the signed-out cutoff/.test(line))

test('a cutoff left by a clock that ran ahead, but within the skew allowance, never stretches a new session past its normal life: that cookie is refused instead', async (t) => {
  const {dir} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  writeFileSync(join(dir, FILE), JSON.stringify({v: 1, before: now() + MAX_AGE + SKEW_S, hashes: {}}), {mode: 0o600})
  const s = await boot()
  const fresh = setCookie(await run(() => s.signIn({email: EMAIL, password: 'fixture-password'})))!
  assert.ok(fresh)
  assert.equal(await who(s, fresh), null)
})

test('a cutoff saved while the clock ran 30 days ahead is clamped in memory when the list loads: a new sign-in works, also after a restart, an earlier session stays refused, the file keeps the saved cutoff, and it is logged once per start without secrets', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  writeFileSync(file, '{"v":1,"before":0,"hashes":{"x":')
  const earlier = sealed()
  const ahead = FROZEN + 30 * DAY_MS
  openSignedOut(dir, MAX_AGE, () => ahead)
  const original = readFileSync(file, 'utf8')
  assert.equal(savedCutoff(file), iso(ahead / 1000 + MAX_AGE), 'the corrupt list is rewritten with the cutoff of a clock 30 days ahead')
  const signIn = (s: SessionModule) => run(() => s.signIn({email: EMAIL, password: 'fixture-password'}))
  const s = await boot()
  assert.equal(readFileSync(file, 'utf8'), original, 'the clamp is never saved')
  const fresh = setCookie(await signIn(s))!
  assert.equal((await who(s, fresh))?.email, EMAIL)
  assert.equal(await who(s, earlier), null)
  assert.equal(await who(s, earlier), null)
  const restarted = await boot()
  assert.equal((await who(restarted, fresh))?.email, EMAIL)
  assert.equal(await who(restarted, earlier), null)
  assert.equal(readFileSync(file, 'utf8'), original, 'a restart leaves the saved cutoff alone')
  assert.equal(clampLines(logged).length === 2, true, `one clamp line per server start\n${logged.join('\n')}`)
  for (const line of clampLines(logged)) {
    assert.equal(line.includes(`${iso(ahead / 1000 + MAX_AGE)} was more than ${SKEW_S} s ahead`), true)
    assert.equal(line.includes(`${iso(now() + MAX_AGE)} is used in memory`), true)
  }
  assert.equal(refusedLines(logged).length === 2, true, 'one refusal line per server start')

  // An hour later the lockout is still fixed after a restart: a new sign-in is accepted and the file is unchanged. A session
  // issued under the clamp of the run before is refused now (documented residual: the clamp is set again at each start).
  t.mock.timers.setTime(FROZEN + 60 * 60 * 1000)
  const later = await boot()
  const again = setCookie(await signIn(later))!
  assert.equal((await who(later, again))?.email, EMAIL)
  assert.equal(await who(later, fresh), null)
  assert.equal(await who(later, earlier), null)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal(clampLines(logged).length === 3, true)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), earlier, fresh, again)
})

test('a clock that steps back two days after detection lets a cookie from the day before detection through only while it is behind: once the clock is fixed it is refused again, also after a restart', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  writeFileSync(file, '{"v":1,"before":0,"hashes":{"x":')
  const dayBefore = sealed(FROZEN / 1000 - DAY_MS / 1000 + MAX_AGE)
  const s = await boot()
  assert.equal(savedCutoff(file), iso(FROZEN / 1000 + MAX_AGE), 'detection with an honest clock saves now + MAX_AGE')
  const original = readFileSync(file, 'utf8')
  assert.equal(await who(s, dayBefore), null)

  t.mock.timers.setTime(FROZEN - 2 * DAY_MS)
  assert.equal((await who(s, dayBefore))?.email, EMAIL, 'documented residual: accepted while the clock runs behind')
  assert.equal((await who(s, dayBefore))?.email, EMAIL)
  assert.equal(readFileSync(file, 'utf8'), original, 'the clamp is never saved')

  t.mock.timers.setTime(FROZEN)
  assert.equal(await who(s, dayBefore), null, 'the clock is fixed: the saved cutoff applies again')
  assert.equal(await who(await boot(), dayBefore), null, 'and it still does after a restart')
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal(clampLines(logged).length === 1, true, `the clamp is logged once in the run where it fired\n${logged.join('\n')}`)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), dayBefore)
})

test('a cutoff within the skew allowance is left alone, and one past it is clamped in memory before it is used, in the same process, without saving the clamp', (t) => {
  const {dir, logged} = world(t)
  const file = join(dir, FILE)
  const at = FROZEN / 1000
  writeFileSync(file, JSON.stringify({v: 1, before: at + MAX_AGE + SKEW_S, hashes: {}}), {mode: 0o600})
  const kept = openSignedOut(dir, MAX_AGE, () => FROZEN)
  assert.equal(iso(kept.cutoff()), iso(at + MAX_AGE + SKEW_S))
  assert.equal(savedCutoff(file), iso(at + MAX_AGE + SKEW_S))
  assert.equal(kept.refuses('v1.issued-now', at + MAX_AGE), true)
  assert.equal(clampLines(logged).length === 0, true)

  let clock = FROZEN + 30 * DAY_MS
  writeFileSync(file, 'not a list')
  const live = openSignedOut(dir, MAX_AGE, () => clock)
  const ahead = savedCutoff(file)
  assert.equal(ahead, iso(at + 30 * DAY_MS / 1000 + MAX_AGE))
  clock = FROZEN
  assert.equal(live.refuses('v1.issued-before-detection', at + MAX_AGE - 60), true)
  assert.equal(live.refuses('v1.issued-after-clamp', at + MAX_AGE + 1), false)
  assert.equal(iso(live.cutoff()), iso(at + MAX_AGE))
  assert.equal(savedCutoff(file), ahead, 'after a clamp the file still holds the original cutoff')
  clock += 60 * 60 * 1000
  assert.equal(live.refuses('v1.issued-after-clamp', at + MAX_AGE + 1), false, 'within one run the clamp holds still')
  live.add('v1.signed-out-under-clamp', at + MAX_AGE + 2)
  assert.equal(live.refuses('v1.signed-out-under-clamp', at + MAX_AGE + 2), true)
  assert.equal(savedCutoff(file), ahead, 'a save for another reason keeps the original cutoff')
  clock = FROZEN - DAY_MS
  assert.equal(iso(live.cutoff()), iso(at - DAY_MS / 1000 + MAX_AGE), 'a further step back lowers the clamp again')
  assert.equal(clampLines(logged).length === 1, true, logged.join('\n'))
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'))
})
