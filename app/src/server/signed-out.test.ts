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
type Listed = {v: number; generation: number; seen: number; hashes: Record<string, number>}
const listed = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Listed
const generationOf = (cookie: string) => unseal<{gen?: unknown}>(cookie, SECRET)?.gen
const expOf = (cookie: string) => unseal<{exp?: unknown}>(cookie, SECRET)?.exp
const signIn = (s: SessionModule) => run(() => s.signIn({email: EMAIL, password: 'fixture-password'}))
const refusedLines = (logged: string[]) => logged.filter((line) => /was refused; the signed-out list is at generation/.test(line))

for (const [found, offset] of [['a day ahead', DAY_MS], ['two days behind', -2 * DAY_MS], ['right', 0]] as const) {
  test(`a corrupt list found while the clock runs ${found} moves to a new generation: earlier cookies are refused with the clock ahead, behind, corrected and after a restart, and a sign-in after the move is accepted until the clock goes back`, async (t) => {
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
    assert.equal((await who(await boot(), after))?.email, EMAIL)
    assert.equal(listed(file).generation === generation, true, 'a restart keeps the generation')

    // The clock going back more than JITTER_S signs every session out once (see the clock tests below), `after` included.
    for (const server of ['this run', 'after a restart'] as const) {
      const at = server === 'this run' ? s : await boot()
      for (const [clock, shift] of CLOCKS) {
        t.mock.timers.setTime(FROZEN + shift)
        assert.equal(await who(at, earlier), null, `earlier cookie, clock ${clock}, ${server}`)
        assert.equal(await who(at, duringFault), null, `cookie issued during the fault, clock ${clock}, ${server}`)
        const moved = listed(file).generation !== generation
        assert.equal(moved, server !== 'this run' || clock !== 'ahead', `the list moves when the clock goes back, clock ${clock}, ${server}`)
        assert.equal((await who(at, after))?.email === EMAIL, !moved, `sign-in after the move, clock ${clock}, ${server}`)
        const again = setCookie(await signIn(at))!
        assert.equal((await who(at, again))?.email, EMAIL, `a new sign-in, clock ${clock}, ${server}`)
      }
    }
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

test('past the cap the list moves to a random generation and forgets its entries: dropped cookies stay refused with the clock ahead at the overflow, after it is corrected and after a restart', (t) => {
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
  const capped = list.generation()
  assert.equal(capped !== 0 && capped !== 1, true, 'a cap overflow draws a random generation, never the next one')
  assert.deepEqual(listed(file), {v: 2, generation: capped, seen: base, hashes: {}})
  assert.equal(logged.some((line) => /passed 3 entries; it starts a new generation/.test(line)), true, logged.join('\n'))

  list.add('v1.from-before', base + 500, 0)
  assert.deepEqual(listed(file).hashes, {}, 'a cookie of an earlier generation is already refused and is not listed')
  const generations: number[] = []
  for (const [name, setClock] of [['ahead', () => {}], ['corrected', () => (clock = FROZEN)], ['corrected, after a restart', () => {}]] as const) {
    setClock()
    const now = name.endsWith('restart') ? openSignedOut(dir, at, 3) : list
    const generation = now.generation()
    generations.push(generation)
    assert.equal(generation === capped, name === 'ahead', `the clock going back 30 days moves the list once more, clock ${name}`)
    for (const n of [1, 2, 3, 4]) assert.equal(now.refuses(`v1.cookie-${n}`, base + n * 100, 0), true, `dropped cookie ${n}, clock ${name}`)
    assert.equal(now.refuses('v1.never-listed', base + 1000, 0), true, `an unlisted earlier cookie, clock ${name}`)
    assert.equal(now.refuses('v1.never-listed', base + 1000, generation), false, `a cookie of the generation the list is at, clock ${name}`)
  }
  assert.equal(generations[2] === generations[1], true, 'a restart keeps the generation')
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
  assert.deepEqual(listed(file), {v: 2, generation: 0, seen: now(), hashes: {}})

  for (const [field, gen] of [['a string', '0'], ['null', null], ['negative', -1], ['a fraction', 0.5]] as const)
    assert.equal(await who(s, seal({email: EMAIL, token: TOKEN, exp: now() + MAX_AGE - 60, gen}, SECRET)), null, `a generation that is ${field}`)

  writeFileSync(file, 'not a list')
  const bumped = await boot()
  assert.equal(await who(bumped, legacy), null, 'refused from the first bump on')
  assert.equal(await who(bumped, fresh), null)
  assert.equal(await who(await boot(), legacy), null, 'and after a restart')
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), legacy, fresh)
})

test('a list saved before generations with a cutoff in force starts a random generation without asking the clock: never 0 and never one a v2 list had before, every earlier cookie is refused, a new sign-in is accepted', async (t) => {
  const {dir, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  const legacy = sealed()
  // A v2 list at generation 1, as a first cap overflow left it in #203 before random cap moves.
  writeFileSync(file, JSON.stringify({v: 2, generation: 1, seen: now(), hashes: {}}), {mode: 0o600})
  const generations = [1]
  const cookies = [setCookie(await signIn(await boot()))!]
  assert.equal(generationOf(cookies[0]!), 1)
  // A cutoff from a clock that ran far ahead, and one already in the past, both refuse every earlier cookie.
  for (const before of [now() + 60 * DAY_MS / 1000, now() - 60]) {
    writeFileSync(file, JSON.stringify({v: 1, before, hashes: {}}), {mode: 0o600})
    const s = await boot()
    const {generation, seen, hashes} = listed(file)
    assert.equal(generation !== 0 && !generations.includes(generation), true, 'not 0, and not the generation of a v2 list written before')
    assert.deepEqual({seen, hashes}, {seen: now(), hashes: {}})
    assert.equal(await who(s, legacy), null)
    for (const cookie of cookies) assert.equal(await who(s, cookie), null, 'a cookie sealed under a v2 list written before')
    const fresh = setCookie(await signIn(s))!
    assert.equal(generationOf(fresh) === generation, true)
    assert.equal((await who(await boot(), fresh))?.email, EMAIL)
    generations.push(generation)
    cookies.push(fresh)
  }
  assert.equal(logged.some((line) => /from before generations had a cutoff in force; it starts a new generation/.test(line)), true)
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), legacy, ...cookies)
})

// What a rollback to main (#188) or #189 does to a v2 list: it cannot read it, so it saves a cutoff of now + 30 days and
// no entries. Once that cutoff has passed, its next save writes `before: 0`.
const rolledBack = (file: string, before: number) => writeFileSync(file, JSON.stringify({v: 1, before, hashes: {}}), {mode: 0o600})

test('rollback and redeploy, upgrade route: a cookie signed out under a v2 list that came from a v1 cutoff stays refused after a rollback rewrites the list', async (t) => {
  const {dir, calls, logged} = world(t, signsIn)
  t.mock.timers.enable({apis: ['Date'], now: FROZEN})
  const file = join(dir, FILE)
  rolledBack(file, now() + MAX_AGE)
  const s = await boot()
  const generation = listed(file).generation
  const out = setCookie(await signIn(s))!
  assert.equal(generationOf(out) === generation, true)
  await run(s.signOut, out)
  assert.equal(Object.keys(listed(file).hashes).length, 1, 'the sign-out is listed')
  for (const [cutoff, before] of [['in force', now() + MAX_AGE], ['passed', 0]] as const) {
    rolledBack(file, before)
    const redeployed = await boot()
    const moved = listed(file).generation
    assert.equal(moved !== generation, true, `the redeploy is not at the generation of the v2 list from before, cutoff ${cutoff}`)
    assert.equal(await who(redeployed, out), null, `cutoff ${cutoff}`)
    assert.equal(await who(await boot(), out), null, `cutoff ${cutoff}, after a restart`)
    const again = setCookie(await signIn(redeployed))!
    assert.equal((await who(await boot(), again))?.email, EMAIL)
  }
  assert.deepEqual(calls.filter((call) => call.startsWith('DELETE')), ['DELETE /v1/auth/logout'])
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), out)
})

test('rollback and redeploy, cap route: a cookie signed out after a first cap overflow from generation 0 stays refused after a rollback rewrites the list', (t) => {
  const {dir, logged} = world(t)
  const file = join(dir, FILE)
  const clock = FROZEN
  const at = () => clock
  const base = clock / 1000
  const list = openSignedOut(dir, at, 3)
  for (const n of [1, 2, 3, 4]) list.add(`v1.cookie-${n}`, base + n * 100, 0)
  const capped = list.generation()
  assert.equal(capped !== 0, true)
  list.add('v1.signed-out', base + MAX_AGE, capped)
  assert.equal(list.refuses('v1.signed-out', base + MAX_AGE, capped), true)
  for (const [cutoff, before] of [['in force', base + MAX_AGE], ['passed', 0]] as const) {
    rolledBack(file, before)
    const redeployed = openSignedOut(dir, at, 3)
    assert.equal(redeployed.generation() !== capped, true, `the redeploy is not at the generation of the v2 list from before, cutoff ${cutoff}`)
    assert.equal(redeployed.refuses('v1.signed-out', base + MAX_AGE, capped), true, `cutoff ${cutoff}`)
    assert.equal(openSignedOut(dir, at, 3).refuses('v1.signed-out', base + MAX_AGE, capped), true, `cutoff ${cutoff}, after a restart`)
    assert.equal(redeployed.refuses('v1.new', base + MAX_AGE, redeployed.generation()), false)
  }
  noSecrets(readFileSync(file, 'utf8') + logged.join('\n'))
})

const DAY_S = DAY_MS / 1000
const clockLine = /^\[session\] The clock went back from \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z to \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z; the signed-out list starts a new generation, so every earlier sign-in is refused and must sign in again$/
const clockLines = (logged: string[]) => logged.filter((line) => /clock went back/.test(line))

for (const when of ['in the same run', 'across a restart'] as const) {
  test(`a clock that ran 40 days ahead and is set back moves the list to a new generation once, ${when}: a cookie signed out or pruned while it ran ahead stays refused, and new sign-ins work`, (t) => {
    const {dir, logged} = world(t)
    const file = join(dir, FILE)
    let clock = FROZEN
    const at = () => clock
    const base = FROZEN / 1000
    const exp = base + MAX_AGE - 60
    let list = openSignedOut(dir, at)
    list.add('v1.signed-out-before', exp, 0)
    clock = FROZEN + 40 * DAY_MS
    list.add('v1.signed-out-ahead', exp, 0)
    list.prune()
    assert.deepEqual(listed(file), {v: 2, generation: 0, seen: base + 40 * DAY_S, hashes: {}}, 'this clock calls both expired: one was pruned early, one never listed')
    clock = FROZEN + 60_000
    if (when === 'across a restart') {
      list = openSignedOut(dir, at)
      assert.equal(listed(file).generation !== 0, true, 'the list moved when it opened')
    } else assert.equal(list.refuses('v1.signed-out-ahead', exp, 0), true, 'refused by the first call after the correction')
    const moved = list.generation()
    assert.equal(moved !== 0, true)
    for (const [server, now] of [['this run', list], ['after a restart', openSignedOut(dir, at)]] as const) {
      assert.equal(now.generation(), moved, `moved once, ${server}`)
      for (const cookie of ['v1.signed-out-before', 'v1.signed-out-ahead']) assert.equal(now.refuses(cookie, exp, 0), true, `${cookie}, ${server}`)
      assert.equal(now.refuses('v1.signed-in-after', base + MAX_AGE, moved), false, `a new sign-in, ${server}`)
    }
    assert.deepEqual(listed(file), {v: 2, generation: moved, seen: base + 60, hashes: {}}, 'seen drops to the clock')
    assert.equal(clockLines(logged).length, 1, logged.join('\n'))
    assert.match(clockLines(logged)[0]!, clockLine)
    assert.equal(statSync(file).mode & 0o777, 0o600)
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'))
  })
}

for (const where of ['this run', 'after a restart'] as const) {
  test(`a sign-out while the clock runs 40 days ahead is not lost when the clock is set back, ${where}: the cookie is refused and a sign-in after the correction is accepted`, async (t) => {
    const {dir, calls, logged} = world(t, signsIn)
    t.mock.timers.enable({apis: ['Date'], now: FROZEN})
    const file = join(dir, FILE)
    const s = await boot()
    const out = setCookie(await signIn(s))!
    t.mock.timers.setTime(FROZEN + 40 * DAY_MS)
    await run(s.signOut, out)
    assert.equal(listed(file).seen, now(), 'the sign-out saved the clock it saw')
    t.mock.timers.setTime(FROZEN + 60_000)
    const at = where === 'this run' ? s : await boot()
    const again = setCookie(await signIn(at))!
    assert.equal((await who(at, again))?.email, EMAIL, 'signed in first after the correction')
    assert.equal(await who(at, out), null)
    const restarted = await boot()
    assert.equal(await who(restarted, out), null, 'and after a restart')
    assert.equal((await who(restarted, again))?.email, EMAIL, 'and after a restart')
    assert.deepEqual(calls.filter((call) => call.startsWith('DELETE')), [], 'the expired cookie asked Barkpark nothing')
    assert.equal(clockLines(logged).length, 1, logged.join('\n'))
    noSecrets(readFileSync(file, 'utf8') + logged.join('\n'), out, again)
  })
}

test('a clock that steps back by up to JITTER_S keeps the generation and the entries; a step past it moves the list, and small steps back add up', (t) => {
  const {dir, logged} = world(t)
  let clock = FROZEN
  const at = () => clock
  const exp = FROZEN / 1000 + MAX_AGE
  const list = openSignedOut(dir, at)
  list.add('v1.out', exp, 0)
  for (const back of [1, 299, 300]) {
    clock = FROZEN - back * 1000
    assert.equal(list.refuses('v1.out', exp, 0), true, `${back} s back`)
    assert.equal(list.refuses('v1.in', exp, 0), false, `${back} s back`)
    list.prune()
    assert.equal(openSignedOut(dir, at).refuses('v1.in', exp, 0), false, `${back} s back, after a restart`)
  }
  assert.deepEqual(clockLines(logged), [], 'no move within JITTER_S')
  clock = FROZEN - 301 * 1000
  assert.equal(list.refuses('v1.in', exp, 0), true, '301 s back moves the list')
  assert.equal(list.generation() !== 0, true)

  const drift = openSignedOut(join(dir, 'drift'), () => clock)
  clock = FROZEN
  assert.equal(drift.refuses('v1.in', exp, 0), false)
  clock = FROZEN - 200_000
  assert.equal(drift.refuses('v1.in', exp, 0), false, '200 s back')
  clock = FROZEN - 400_000
  assert.equal(drift.refuses('v1.in', exp, 0), true, 'two steps of 200 s back add up past JITTER_S')
  assert.equal(clockLines(logged).length, 2)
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

test('a v2 list whose seen no Date can hold is not a signed-out list: it moves to a random generation and nothing throws', (t) => {
  const {dir, logged} = world(t)
  writeFileSync(join(dir, FILE), JSON.stringify({v: 2, generation: 5, seen: Number.MAX_SAFE_INTEGER, hashes: {}}), {mode: 0o600})
  const list = openSignedOut(dir, () => FROZEN)
  assert.equal(list.generation() !== 5 && list.generation() !== 0, true)
  assert.equal(listed(join(dir, FILE)).seen, FROZEN / 1000)
  assert.equal(logged.some((line) => /could not be read \(SyntaxError\)/.test(line)), true, logged.join('\n'))
})

const ended = async (s: SessionModule, cookies: string) =>
  (await requestHandler(async () => Response.json(s.signInEnded()))(new Request('https://barkever.invalid', {headers: {cookie: cookies}}), undefined)).json()

test('a sign-in that Barkpark refuses or that ran out is explained; a first visit, a sign-out and a live session are not', async (t) => {
  world(t, async (path) => new Response(null, {status: path === '/v1/auth/me' ? 401 : 204}))
  const s = await boot()
  const refused = await run(s.whoAmI, sealed())
  assert.equal(await refused.json(), null)
  assert.equal(setCookie(refused), '')
  const left = refused.headers.getSetCookie().find((c) => c.startsWith(`${s.ENDED}=`))!.split(';')[0]!
  assert.equal(await ended(s, left), true)
  assert.equal(await ended(s, `${COOKIE}=${sealed(now() - 1)}`), true)
  assert.equal(await ended(s, ''), false)
  assert.equal(await ended(s, `${COOKIE}=${sealed(now() + 1000)}`), false)
  assert.equal((await run(s.signOut, sealed(now() + 2000))).headers.getSetCookie().some((c) => c.startsWith(s.ENDED)), false)
})

test('signing in again clears the explanation', async (t) => {
  world(t, signsIn)
  const s = await boot()
  const res = await requestHandler(async () => Response.json(await s.signIn({email: EMAIL, password: 'fixture-password'})))(new Request('https://barkever.invalid', {method: 'POST', headers: {cookie: `${s.ENDED}=1`}}), undefined)
  assert.ok(setCookie(res))
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith(`${s.ENDED}=;`) && /Max-Age=0/i.test(c)))
})
