import assert from 'node:assert/strict'
import {chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {requestHandler} from '@tanstack/react-start/server'
import {seal, unseal} from './seal.ts'
import {FILE, openSignedOut} from './signed-out.ts'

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
  const list = openSignedOut(dir, at)
  const soon = clock / 1000 + 60
  const later = clock / 1000 + MAX_AGE
  list.add('v1.soon', soon, 0)
  list.add('v1.later', later, 0)
  const saved = () => Object.keys(JSON.parse(readFileSync(join(dir, FILE), 'utf8')).hashes).length
  assert.equal(saved(), 2)
  clock += 61_000
  const reloaded = openSignedOut(dir, at)
  assert.equal(saved(), 1)
  assert.equal(reloaded.refuses('v1.later', later, 0), true)
  clock += MAX_AGE * 1000
  reloaded.prune()
  assert.equal(saved(), 0)
  list.add('v1.expired', clock / 1000 - 1, 0)
  assert.equal(list.refuses('v1.expired', clock / 1000 - 1, 0), false)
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
    const fresh = openSignedOut(dir, () => Date.now() + 2000)
    const exp = Math.floor((Date.now() + 2000) / 1000) + MAX_AGE
    assert.equal(fresh.generation() !== 0, true, 'the list moved to a new generation')
    assert.equal(fresh.refuses('v1.issued-after', exp, fresh.generation()), false)
    assert.equal(fresh.refuses('v1.issued-before', exp, 0), true)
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
const CLOCKS = [['ahead', DAY_MS], ['behind', -2 * DAY_MS], ['corrected', 0]] as const
type Listed = {v: number; generation: number; hashes: Record<string, number>}
const listed = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Listed
const generationOf = (cookie: string) => unseal<{gen?: unknown}>(cookie, SECRET)?.gen
const expOf = (cookie: string) => unseal<{exp?: unknown}>(cookie, SECRET)?.exp
const signIn = (s: SessionModule) => run(() => s.signIn({email: EMAIL, password: 'fixture-password'}))
const refusedLines = (logged: string[]) => logged.filter((line) => /was refused; the signed-out list is at generation/.test(line))

for (const [found, offset] of [['a day ahead', DAY_MS], ['two days behind', -2 * DAY_MS], ['right', 0]] as const) {
  test(`a corrupt list found while the clock runs ${found} moves to a new generation: earlier cookies are refused with the clock ahead, behind, corrected and after a restart, and a sign-in after the move is accepted throughout`, async (t) => {
    const {dir, logged} = world(t, signsIn)
    t.mock.timers.enable({apis: ['Date'], now: FROZEN})
    const file = join(dir, FILE)
    writeFileSync(file, JSON.stringify({v: 2, generation: 1, hashes: {}}), {mode: 0o600})
    const first = await boot()
    const earlier = setCookie(await signIn(first))!
    assert.equal(generationOf(earlier), 1)
    // Issued during the fault, while the clock ran a day ahead: it expires after anything an honest clock would issue now.
    t.mock.timers.setTime(FROZEN + DAY_MS)
    const duringFault = setCookie(await signIn(first))!
    assert.equal((await who(first, duringFault))?.email, EMAIL)

    writeFileSync(file, '{"v":2,"generation":1,"hashes":{"x":')
    t.mock.timers.setTime(FROZEN + offset)
    const s = await boot()
    const generation = listed(file).generation
    assert.equal(generation !== 1 && generation !== 0, true, 'the corrupt rewrite moved to a new generation')
    const after = setCookie(await signIn(s))!
    assert.equal(generationOf(after) === generation, true, 'a new session carries the generation the list is at')
    assert.equal(expOf(after), Math.floor((FROZEN + offset) / 1000) + MAX_AGE, 'a new session lives MAX_AGE, never longer')

    for (const server of ['this run', 'after a restart'] as const) {
      const at = server === 'this run' ? s : await boot()
      for (const [clock, shift] of CLOCKS) {
        t.mock.timers.setTime(FROZEN + shift)
        assert.equal(await who(at, earlier), null, `earlier cookie, clock ${clock}, ${server}`)
        assert.equal(await who(at, duringFault), null, `cookie issued during the fault, clock ${clock}, ${server}`)
        assert.equal((await who(at, after))?.email, EMAIL, `sign-in after the move, clock ${clock}, ${server}`)
      }
    }
    assert.equal(listed(file).generation === generation, true, 'a restart keeps the generation')
    assert.equal(logged.some((line) => /signed-out list could not be read \(SyntaxError\); it starts a new generation/.test(line)), true)
    assert.equal(refusedLines(logged).length === 2, true, `the refusal is logged once per server start\n${logged.join('\n')}`)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), earlier, duringFault, after)
  })
}

test('a sign-out after the generation moved is listed and stays refused after a restart; a sign-in after it is accepted', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  writeFileSync(join(dir, FILE), 'not a list')
  const s = await boot()
  const out = setCookie(await signIn(s))!
  await run(s.signOut, out)
  assert.equal(await who(s, out), null)
  const restarted = await boot()
  assert.equal(await who(restarted, out), null)
  const again = setCookie(await signIn(restarted))!
  assert.equal((await who(await boot(), again))?.email, EMAIL)
  assert.equal(Object.keys(listed(join(dir, FILE)).hashes).length, 1)
  noSecrets(readFileSync(join(dir, FILE), 'utf8') + logged.join('\n'), out, again)
})

test('past the cap the list moves to the next generation and forgets its entries: dropped cookies stay refused with the clock ahead at the overflow, after it is corrected and after a restart', (t) => {
  const {dir, logged} = world(t)
  const file = join(dir, FILE)
  let clock = FROZEN + 30 * DAY_MS
  const at = () => clock
  const base = clock / 1000
  const list = openSignedOut(dir, at, 3)
  assert.equal(list.generation(), 0)
  for (const n of [1, 2, 3]) list.add(`v1.cookie-${n}`, base + n * 100, 0)
  assert.equal(list.generation(), 0)
  list.add('v1.cookie-4', base + 400, 0)
  assert.equal(list.generation(), 1)
  assert.deepEqual(listed(file), {v: 2, generation: 1, hashes: {}})
  assert.equal(logged.some((line) => /passed 3 entries; it starts generation 1/.test(line)), true, logged.join('\n'))

  list.add('v1.from-before', base + 500, 0)
  assert.deepEqual(listed(file).hashes, {}, 'a cookie of an earlier generation is already refused and is not listed')
  for (const [name, setClock] of [['ahead', () => {}], ['corrected', () => (clock = FROZEN)], ['corrected, after a restart', () => {}]] as const) {
    setClock()
    const now = name.endsWith('restart') ? openSignedOut(dir, at, 3) : list
    assert.equal(now.generation(), 1)
    for (const n of [1, 2, 3, 4]) assert.equal(now.refuses(`v1.cookie-${n}`, base + n * 100, 0), true, `dropped cookie ${n}, clock ${name}`)
    assert.equal(now.refuses('v1.never-listed', base + 1000, 0), true, `an unlisted earlier cookie, clock ${name}`)
    assert.equal(now.refuses('v1.never-listed', base + 1000, 1), false, `a cookie of the new generation, clock ${name}`)
  }
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'))
})

test('a cookie sealed before generations counts as generation 0: accepted while the list is at 0, also with a list saved before generations, and refused from the first bump on, also after a restart', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  const legacy = sealed()
  assert.equal(generationOf(legacy), undefined)
  const s = await boot()
  assert.equal((await who(s, legacy))?.email, EMAIL, 'no list yet: generation 0')
  const fresh = setCookie(await signIn(s))!
  assert.equal(generationOf(fresh), 0)

  writeFileSync(file, JSON.stringify({v: 1, before: 0, hashes: {}}), {mode: 0o600})
  assert.equal((await who(await boot(), legacy))?.email, EMAIL, 'a list from before generations with no cutoff stays at generation 0')
  assert.deepEqual(listed(file), {v: 2, generation: 0, hashes: {}})

  for (const [field, gen] of [['a string', '0'], ['null', null], ['negative', -1], ['a fraction', 0.5]] as const)
    assert.equal(await who(s, seal({email: EMAIL, token: TOKEN, exp: now() + MAX_AGE - 60, gen}, SECRET)), null, `a generation that is ${field}`)

  writeFileSync(file, 'not a list')
  const bumped = await boot()
  assert.equal(await who(bumped, legacy), null, 'refused from the first bump on')
  assert.equal(await who(bumped, fresh), null)
  assert.equal(await who(await boot(), legacy), null, 'and after a restart')
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), legacy, fresh)
})

test('a list saved before generations with a cutoff in force starts generation 1 without asking the clock: every earlier cookie is refused, a new sign-in is accepted', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  const legacy = sealed()
  // A cutoff from a clock that ran far ahead, and one already in the past, both refuse every earlier cookie.
  for (const before of [now() + 60 * DAY_MS / 1000, now() - 60]) {
    writeFileSync(file, JSON.stringify({v: 1, before, hashes: {}}), {mode: 0o600})
    const s = await boot()
    assert.deepEqual(listed(file), {v: 2, generation: 1, hashes: {}})
    assert.equal(await who(s, legacy), null)
    const fresh = setCookie(await signIn(s))!
    assert.equal(generationOf(fresh), 1)
    assert.equal((await who(await boot(), fresh))?.email, EMAIL)
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), legacy, fresh)
  }
  assert.equal(logged.some((line) => /from before generations had a cutoff in force; it starts generation 1/.test(line)), true)
})

test('a cookie of a later generation than the list is refused too: the list went back (restored, or its save failed)', (t) => {
  const {dir} = world(t)
  writeFileSync(join(dir, FILE), JSON.stringify({v: 2, generation: 5, hashes: {}}), {mode: 0o600})
  const list = openSignedOut(dir, () => FROZEN)
  const exp = FROZEN / 1000 + MAX_AGE
  assert.equal(list.refuses('v1.current', exp, 5), false)
  assert.equal(list.refuses('v1.earlier', exp, 4), true)
  assert.equal(list.refuses('v1.later', exp, 6), true)
})
