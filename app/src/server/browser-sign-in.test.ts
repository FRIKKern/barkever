import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {cancel, poll, start, trustedPage, type Keep, type Polled, type Started} from './browser-sign-in.ts'

const CLOUD = 'https://api.cloud.invalid'
const BOX = 'https://box.invalid'
const DEVICE = 'fixture-device-code-0001'
const NO_WORKSPACE = 'ada@example.test doesn’t have access to the Barkever workspace on box.invalid. Ask whoever runs it to invite ada@example.test, then sign in again.'
const NO_ACCESS = {state: 'stopped', why: 'no-access', message: NO_WORKSPACE, accountPage: 'https://cloud.invalid/'}
const SESSION = 'fixture-cloud-session-0001'
const APP = 'bpapp_fixture-app-token-0001'

type Call = {method: string; url: string; auth: string | null; team: string | null; body: unknown}
type Answer = Response | 'offline'
type World = {fleet?: () => Answer; start?: () => Answer | Promise<Answer>; poll: Answer[] | ((device: string) => Answer); workspace?: number | 'offline'; mint?: () => Answer}

const kept: string[] = []
const keep: Keep = (_email, token) => void kept.push(token)

function world(t: TestContext, w: World) {
  const env = process.env
  process.env = {BARKPARK_URL: BOX, BARKPARK_CLOUD_URL: CLOUD, BARKEVER_BROWSER_SIGN_IN: '1'}
  kept.length = 0
  t.after(() => void (process.env = env))
  t.mock.timers.enable({apis: ['Date'], now: 1_000_000})
  const calls: Call[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    const method = init.method ?? 'GET'
    calls.push({method, url, auth: headers.get('authorization'), team: headers.get('x-barkpark-team'), body: init.body ? JSON.parse(String(init.body)) : undefined})
    const answer = await route(w, method, url, init.body ? JSON.parse(String(init.body)) : undefined)
    if (answer === 'offline') throw new TypeError('fetch failed')
    return answer
  })
  return calls
}

function route(w: World, method: string, url: string, body: {device_code?: string} = {}): Answer | Promise<Answer> {
  const path = url.replace(CLOUD, 'cloud:').replace(BOX, 'box:')
  if (path === 'cloud:/v1/auth/device/start') return (w.start ?? opened)()
  if (path === 'cloud:/v1/auth/device/poll') return typeof w.poll === 'function' ? w.poll(String(body.device_code)) : (w.poll.shift() ?? Response.json({status: 'pending'}))
  if (path === 'cloud:/v1/me') return Response.json({user: {email: 'ada@example.test'}})
  if (path === 'cloud:/v1/barkparks?scope=all') return w.fleet?.() ?? Response.json({barkparks: [{id: 'other', url: 'https://elsewhere.invalid'}, {id: 'bp-1', url: BOX, host: 'box.invalid', team: {id: 'team-1'}}]})
  if (path === 'cloud:/v1/barkparks/bp-1/app-token') return w.mint?.() ?? Response.json({token: APP, workspace_id: 'ws-1'})
  if (path === 'cloud:/v1/auth/logout') return Response.json({ok: true})
  if (path.startsWith('box:/w/barkever/p/default/v1/data/query/fixtures/note?')) return w.workspace === 'offline' ? 'offline' : new Response(null, {status: w.workspace ?? 200})
  if (path === 'box:/v1/auth/app-tokens/current' && method === 'DELETE') return Response.json({ok: true})
  return new Response(null, {status: 599})
}

const opened = () => Response.json({device_code: DEVICE, user_code: 'WXYZ-2345', verification_uri: 'https://cloud.invalid/activate', verification_uri_complete: 'https://cloud.invalid/activate?code=WXYZ-2345', interval: 5, expires_in: 600})
const approved = () => Response.json({token: SESSION, team_id: 'team-1'})
const gone = () => Response.json({error: 'expired_or_invalid'}, {status: 404})
const paths = (calls: Call[]) => calls.map((c) => `${c.method} ${c.url.replace(CLOUD, 'cloud:').replace(BOX, 'box:').split('?')[0]}`)

async function started(): Promise<Extract<Started, {state: 'started'}>> {
  const s = await start()
  assert.equal(s.state, 'started')
  return s as Extract<Started, {state: 'started'}>
}

async function after(t: TestContext, seconds: number, flow: string): Promise<Polled> {
  t.mock.timers.tick(seconds * 1000)
  return poll(flow, keep)
}

test('start, pending, approval: the app token reaches the session and the Cloud session is ended', async (t) => {
  const calls = world(t, {poll: [Response.json({status: 'pending'}), approved()]})
  const s = await started()
  assert.deepEqual({code: s.code, url: s.url, every: s.every}, {code: 'WXYZ-2345', url: 'https://cloud.invalid/activate?code=WXYZ-2345', every: 5})
  assert.deepEqual(await poll(s.flow, keep), {state: 'waiting', every: 5, offline: false}, 'a poll before the server interval waits without calling Cloud')
  assert.deepEqual(await after(t, 5, s.flow), {state: 'waiting', every: 5, offline: false})
  assert.deepEqual(await after(t, 5, s.flow), {state: 'signed-in', email: 'ada@example.test'})
  assert.deepEqual(kept, [APP])
  assert.deepEqual(paths(calls), [
    'POST cloud:/v1/auth/device/start',
    'POST cloud:/v1/auth/device/poll',
    'POST cloud:/v1/auth/device/poll',
    'GET cloud:/v1/me',
    'GET cloud:/v1/barkparks',
    'POST cloud:/v1/barkparks/bp-1/app-token',
    'HEAD box:/w/barkever/p/default/v1/data/query/fixtures/note',
    'DELETE cloud:/v1/auth/logout',
  ])
  assert.deepEqual(calls[1]!.body, {device_code: DEVICE})
  assert.equal(calls[5]!.team, 'team-1')
  assert.deepEqual(calls[5]!.body, {workspace: 'barkever'})
  assert.equal(calls[6]!.auth, `Bearer ${APP}`)
  assert.equal(calls[7]!.auth, `Bearer ${SESSION}`)
  assert.deepEqual(await after(t, 5, s.flow), {state: 'stopped', why: 'cancelled', message: 'Sign-in cancelled.'}, 'an approved flow is over')
})

test('a declined sign-in stops before the code expires and says so', async (t) => {
  world(t, {poll: [gone()]})
  const s = await started()
  const step = await after(t, 5, s.flow)
  assert.equal(step.state === 'stopped' && step.why, 'denied')
  assert.match((step as {message: string}).message, /declined in the browser/)
})

test('an expired code stops with its own message, with or without asking Cloud', async (t) => {
  const calls = world(t, {poll: []})
  const s = await started()
  const step = await after(t, 600, s.flow)
  assert.equal(step.state === 'stopped' && step.why, 'expired')
  assert.equal(paths(calls).filter((p) => p.endsWith('/device/poll')).length, 0)
})

test('Cloud saying expired_token ends the flow as expired', async (t) => {
  world(t, {poll: [Response.json({error: 'expired_token'}, {status: 400})]})
  const s = await started()
  const step = await after(t, 5, s.flow)
  assert.equal(step.state === 'stopped' && step.why, 'expired')
})

test('cancel forgets the device code: later polls never reach Cloud', async (t) => {
  const calls = world(t, {poll: [approved()]})
  const s = await started()
  assert.equal(cancel(s.flow).why, 'cancelled')
  const step = await after(t, 5, s.flow)
  assert.equal(step.state === 'stopped' && step.why, 'cancelled')
  assert.deepEqual(paths(calls), ['POST cloud:/v1/auth/device/start'])
})

test('a new start replaces the old flow', async (t) => {
  world(t, {poll: []})
  const first = await started()
  const second = await started()
  assert.notEqual(first.flow, second.flow)
  assert.equal((await after(t, 5, first.flow)).state, 'stopped')
  assert.equal((await poll(second.flow, keep)).state, 'waiting')
})

const LATE_DEVICE = 'fixture-device-code-0002'
const lateOpened = () => Response.json({device_code: LATE_DEVICE, user_code: 'WXYZ-6789', verification_uri_complete: 'https://cloud.invalid/activate?code=WXYZ-6789', interval: 5, expires_in: 600})

function deferred() {
  let answer!: (a: Answer) => void
  const promise = new Promise<Answer>((done) => (answer = done))
  return {promise, answer}
}

const orders = [
  ['the older start answers after the newer one', ['newer', 'older']],
  ['the older start answers before the newer one', ['older', 'newer']],
] as const

async function twoStarts(t: TestContext, order: readonly ('older' | 'newer')[], pollBy: (device: string) => Answer = () => Response.json({status: 'pending'})) {
  const answers = {older: deferred(), newer: deferred()}
  const queue = [answers.older, answers.newer]
  const calls = world(t, {start: () => queue.shift()!.promise, poll: pollBy})
  const pending = {older: start(), newer: start()}
  const done: Partial<Record<'older' | 'newer', Started>> = {}
  for (const which of order) {
    answers[which].answer(which === 'older' ? lateOpened() : opened())
    done[which] = await pending[which]
  }
  return {calls, older: done.older!, newer: done.newer!}
}

const polledDevices = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/device/poll')).map((c) => String((c.body as {device_code?: unknown}).device_code)).join(' ')

for (const [name, order] of orders) {
  test(`two starts in flight, ${name}: the newer flow stays current and keeps waiting`, async (t) => {
    const {calls, older, newer} = await twoStarts(t, order)
    assert.equal(older.state === 'stopped' && older.why, 'cancelled')
    assert.equal(newer.state, 'started')
    const step = await after(t, 5, (newer as Extract<Started, {state: 'started'}>).flow)
    assert.equal(step.state, 'waiting')
    assert.equal(polledDevices(calls), DEVICE)
  })

  for (const cancelOlder of [true, false]) {
    test(`two starts in flight, ${name}, the older cancel ${cancelOlder ? 'lands' : 'is lost'}: the older attempt leaves nothing to poll and never signs in`, async (t) => {
      const {calls, older, newer} = await twoStarts(t, order, (device) => (device === LATE_DEVICE ? approved() : Response.json({status: 'pending'})))
      if (cancelOlder && older.state === 'started') cancel(older.flow)
      const flows = [older, newer].flatMap((s) => (s.state === 'started' ? [s.flow] : []))
      t.mock.timers.tick(5000)
      const steps = await Promise.all(flows.map((f) => poll(f, keep)))
      assert.equal(steps.some((s) => s.state === 'signed-in'), false)
      assert.equal(kept.join(' '), '')
      assert.equal(polledDevices(calls).includes(LATE_DEVICE), false)
    })
  }

  test(`two starts in flight, ${name}: only the current attempt gets a page to open`, async (t) => {
    const {older, newer} = await twoStarts(t, order)
    const pages = [older, newer].flatMap((s) => (s.state === 'started' ? [s.url] : []))
    assert.equal(pages.join(' '), 'https://cloud.invalid/activate?code=WXYZ-2345')
  })
}

test('an older start that fails after a newer one began reports cancelled, not offline, and leaves the newer flow alone', async (t) => {
  const answers = [deferred(), deferred()]
  const queue = [...answers]
  world(t, {start: () => queue.shift()!.promise, poll: []})
  const older = start()
  const newer = start()
  answers[1]!.answer(opened())
  const current = await newer
  answers[0]!.answer('offline')
  const late = await older
  assert.equal(late.state === 'stopped' && late.why, 'cancelled')
  assert.equal((await after(t, 5, (current as Extract<Started, {state: 'started'}>).flow)).state, 'waiting')
})

test('network errors: start says offline; a failed poll keeps waiting, backs off and recovers', async (t) => {
  let down = true
  world(t, {start: () => (down ? 'offline' : opened()), poll: ['offline', approved()]})
  const off = await start()
  assert.equal(off.state === 'stopped' && off.why, 'offline')
  down = false
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {state: 'waiting', every: 10, offline: true})
  assert.deepEqual(await after(t, 5, s.flow), {state: 'waiting', every: 10, offline: false}, 'the widened interval holds the next poll back')
  assert.equal((await after(t, 5, s.flow)).state, 'signed-in')
})

test('a server error while polling is treated like a dropped connection', async (t) => {
  world(t, {poll: [new Response('oops', {status: 502})]})
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {state: 'waiting', every: 10, offline: true})
})

test('slow_down widens the poll interval', async (t) => {
  world(t, {poll: [Response.json({error: 'slow_down'}, {status: 429})]})
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {state: 'waiting', every: 10, offline: false})
})

test('the verification page must be on the configured Barkpark Cloud host', () => {
  const ok = ['https://api.cloud.invalid/activate', 'https://cloud.invalid/activate?code=AB', 'https://cloud.invalid:443/x']
  const bad = ['http://cloud.invalid/activate', 'https://evil.invalid/activate', 'https://cloud.invalid.evil.invalid/', 'https://evilcloud.invalid/', 'https://user@cloud.invalid/', 'https://invalid/', 'javascript:alert(1)', 'file:///etc/passwd', '', null, 42]
  for (const url of ok) assert.ok(trustedPage(url, CLOUD), String(url))
  for (const url of bad) assert.equal(trustedPage(url, CLOUD), undefined, String(url))
  assert.equal(trustedPage('https://api.barkpark.cloud/x', 'https://api.barkpark.cloud'), 'https://api.barkpark.cloud/x')
  assert.equal(trustedPage('https://barkpark.cloud/activate', 'https://api.barkpark.cloud'), 'https://barkpark.cloud/activate')
  assert.equal(trustedPage('https://cloud/activate', 'https://api.barkpark.cloud'), undefined)
})

test('an untrusted verification page is refused and leaves no flow behind', async (t) => {
  const calls = world(t, {start: () => Response.json({device_code: DEVICE, user_code: 'WXYZ-2345', verification_uri_complete: 'https://evil.invalid/activate?code=WXYZ-2345', interval: 5, expires_in: 600}), poll: [approved()]})
  const s = await start()
  assert.equal(s.state === 'stopped' && s.why, 'failed')
  assert.ok(!JSON.stringify(s).includes('evil.invalid'))
  assert.equal(calls.length, 1)
})

test('a token that cannot open the Barkever workspace is revoked and reported', async (t) => {
  const calls = world(t, {poll: [approved()], workspace: 403})
  const s = await started()
  const step = await after(t, 5, s.flow)
  assert.deepEqual(step, NO_ACCESS)
  assert.deepEqual(kept, [])
  assert.ok(paths(calls).includes('DELETE box:/v1/auth/app-tokens/current'))
  assert.equal(calls.find((c) => c.url.endsWith('/app-tokens/current'))!.auth, `Bearer ${APP}`)
  assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
})

const mintRefusals: [string, number, string][] = [
  ['invalid_workspace', 422, 'This app’s Barkpark workspace setting (“barkever”) isn’t valid. Use email and password, and tell whoever set up Barkever.'],
  ['suspended', 409, 'box.invalid is suspended, so Barkpark Cloud can’t sign you in to it.'],
  ['not_live', 409, 'box.invalid isn’t running yet. Try again later, or use email and password.'],
  ['no_admin_token', 404, 'Barkpark Cloud can’t sign this app in to box.invalid yet. Use email and password instead.'],
  ['rate_limited', 429, 'Too many sign-ins just now. Wait a minute, then try again.'],
  ['app_token_unsupported', 409, 'Barkpark Cloud can’t sign this app in to box.invalid yet. Use email and password instead.'],
]
for (const [code, status, message] of mintRefusals) {
  test(`Cloud refusing the app token with ${status} ${code} explains it and keeps nothing`, async (t) => {
    const calls = world(t, {poll: [approved()], mint: () => Response.json({error: code}, {status})})
    const s = await started()
    const step = await after(t, 5, s.flow)
    assert.deepEqual(step, {state: 'stopped', why: 'failed', message})
    assert.deepEqual(kept, [])
    assert.ok(!paths(calls).some((p) => p.startsWith('HEAD box:')))
    assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
  })
}

test('an account whose Barkpark Cloud team does not have this Barkpark is told whom to ask, and nothing is minted', async (t) => {
  const calls = world(t, {poll: [approved()], fleet: () => Response.json({barkparks: []})})
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {...NO_ACCESS, message: 'ada@example.test doesn’t have access to box.invalid in Barkpark Cloud. Ask whoever runs it to invite ada@example.test, then sign in again.'})
  assert.ok(!paths(calls).some((p) => p.endsWith('/app-token')))
  assert.deepEqual(kept, [])
  assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
})

for (const [name, fleet, status] of [
  ...[400, 401, 403, 404, 408, 409, 422, 429, 500, 503].map((n) => [String(n), () => new Response(null, {status: n}), n] as const),
  ['200 without a list', () => Response.json({ok: true}), 200],
  ['200 that is not JSON', () => new Response('<html>'), 200],
] as const) {
  test(`Cloud answering ${name} for the list of Barkparks is a failure, not missing access`, async (t) => {
    const calls = world(t, {poll: [approved()], fleet})
    const s = await started()
    assert.deepEqual(await after(t, 5, s.flow), {state: 'stopped', why: 'failed', message: `Barkpark could not list what ada@example.test can open (${status}). Try again.`})
    assert.deepEqual(kept, [])
    assert.ok(!paths(calls).some((p) => p.endsWith('/app-token')))
    assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
  })
}

test('a Barkpark listed without an id is a failure, not missing access', async (t) => {
  const calls = world(t, {poll: [approved()], fleet: () => Response.json({barkparks: [{url: BOX}]})})
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {state: 'stopped', why: 'failed', message: 'Barkpark sent an incomplete answer about box.invalid. Try again.'})
  assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
})

for (const [error, status] of [['workspace_forbidden', 403], ['not_found', 404]] as const) {
  test(`a Cloud that refuses the Barkever workspace with ${status} ${error} names the account and whom to ask`, async (t) => {
    const calls = world(t, {poll: [approved()], mint: () => Response.json({error}, {status})})
    const s = await started()
    assert.deepEqual(await after(t, 5, s.flow), NO_ACCESS)
    assert.ok(!paths(calls).some((p) => p.startsWith('HEAD box:')))
    assert.deepEqual(kept, [])
    assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
  })
}

const mintFailures: [number, string | undefined][] = [
  [200, undefined], [302, undefined], [400, 'bad_request'], [401, 'unauthorized'], [403, undefined], [403, 'something_new'], [404, 'something_new'],
  [408, undefined], [409, 'something_new'], [409, 'workspace_forbidden'], [422, 'something_new'], [500, 'decrypt_failed'], [502, 'instance_unreachable'],
]
for (const [status, error] of mintFailures) {
  test(`Cloud answering the app token with ${status} ${error ?? 'and no reason'} is a failure, not missing access`, async (t) => {
    const calls = world(t, {poll: [approved()], mint: () => Response.json(error ? {error} : {}, {status})})
    const s = await started()
    assert.deepEqual(await after(t, 5, s.flow), {state: 'stopped', why: 'failed', message: `Barkpark could not finish signing you in (${status}). Try again.`})
    assert.deepEqual(kept, [])
    assert.ok(!paths(calls).some((p) => p.startsWith('HEAD box:')))
    assert.equal(paths(calls).at(-1), 'DELETE cloud:/v1/auth/logout')
  })
}

for (const status of [302, 400, 401, 403, 404, 408, 409, 422, 429, 500, 503]) {
  test(`the workspace check answering ${status} keeps nothing, revokes the app token and ends the Cloud session`, async (t) => {
    const calls = world(t, {poll: [approved()], workspace: status})
    const s = await started()
    const step = await after(t, 5, s.flow)
    assert.deepEqual(step, status === 403 || status === 404 ? NO_ACCESS : {state: 'stopped', why: 'failed', message: `Barkpark could not open your notes (${status}). Try again.`})
    assert.deepEqual(kept, [])
    assert.deepEqual(paths(calls).slice(-2), ['DELETE box:/v1/auth/app-tokens/current', 'DELETE cloud:/v1/auth/logout'])
  })
}

test('losing the connection during the workspace check keeps nothing, revokes the app token and ends the Cloud session', async (t) => {
  const calls = world(t, {poll: [approved()], workspace: 'offline'})
  const s = await started()
  assert.deepEqual(await after(t, 5, s.flow), {state: 'stopped', why: 'offline', message: 'Lost the connection to Barkpark while finishing sign-in. Try again.'})
  assert.deepEqual(kept, [])
  assert.deepEqual(paths(calls).slice(-2), ['DELETE box:/v1/auth/app-tokens/current', 'DELETE cloud:/v1/auth/logout'])
})

for (const [name, interrupt] of [['cancelled', (flow: string) => void cancel(flow)], ['replaced', () => void start()]] as const) {
  test(`a flow ${name} while the token is being minted signs nobody in and revokes the token`, async (t) => {
    let flow = ''
    const calls = world(t, {poll: [approved()], mint: () => (interrupt(flow), Response.json({token: APP}))})
    flow = (await started()).flow
    const step = await after(t, 5, flow)
    assert.equal(step.state === 'stopped' && step.why, 'cancelled')
    assert.deepEqual(kept, [])
    assert.equal(calls.find((c) => c.url === `${BOX}/v1/auth/app-tokens/current`)?.auth, `Bearer ${APP}`)
  })
}

test('a session that cannot be kept is revoked and reported', async (t) => {
  const calls = world(t, {poll: [approved()]})
  const s = await started()
  t.mock.timers.tick(5000)
  const step = await poll(s.flow, () => {
    throw new Error('cookie jar unavailable')
  })
  assert.equal(step.state === 'stopped' && step.why, 'failed')
  assert.equal(calls.find((c) => c.url === `${BOX}/v1/auth/app-tokens/current`)?.auth, `Bearer ${APP}`)
})

test('outside the Mac app the browser flow refuses every step and never reaches Cloud', async (t) => {
  const calls = world(t, {poll: [approved()]})
  delete process.env.BARKEVER_BROWSER_SIGN_IN
  for (const step of [await start(), await poll('any', keep), cancel('any')]) {
    assert.deepEqual(step, {state: 'stopped', why: 'failed', message: 'Sign in with Barkpark works only in the Barkever Mac app. Use email and password.'})
  }
  assert.deepEqual(calls, [])
  assert.deepEqual(kept, [])
})

test('no token or device code reaches the logs or anything the window is shown', async (t) => {
  const printed: string[] = []
  for (const name of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) t.mock.method(console, name, (...args: unknown[]) => void printed.push(args.map(String).join(' ')))
  const shown: unknown[] = []
  const runs: [string, World][] = [
    ['approved after a dropped poll', {poll: ['offline', Response.json({status: 'pending'}), approved()]}],
    ['workspace refused', {poll: [approved()], workspace: 403}],
    ['declined', {poll: [gone()]}],
  ]
  for (const [name, w] of runs) {
    await t.test(name, async (t) => {
      world(t, w)
      const s = await started()
      shown.push(s)
      for (let i = 0; i < 4; i++) {
        shown.push(await after(t, 10, s.flow))
      }
    })
  }
  const seen = JSON.stringify(shown) + printed.join('\n')
  for (const secret of [DEVICE, SESSION, APP]) assert.ok(!seen.includes(secret), secret)
  assert.ok(shown.length > 6)
})
