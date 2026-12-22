import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {fixtures, seed} from './seed.ts'
import {bp} from './backend.ts'
import {IN_TEST_CAP_MS, SEED_CAP_MS, oneJob, writeAndPublish, type Post} from './write-and-publish.ts'

type Publish = {id: string; type: string; ifRevisionID?: string; publishApproval?: {review: string; confirm: boolean}}
type Patch = {id: string; set: object; ifRevisionID?: string}
type Mutation = {createOrReplace?: {_id: string}; patch?: Patch; publish?: Publish}
type Server = 'today' | 'today, edited before publish' | 'next' | 'next without reviews' | 'edited before review' | 'edited after review'

const script = fileURLToPath(new URL('../../scripts/seed-fixtures.mjs', import.meta.url))
const dataset = 'e2e-20261222000000-428'

async function barkpark(t: TestContext, kind: Server, busyOnce = false) {
  const drafts = new Map<string, string>()
  const published: Publish[] = []
  const calls: string[] = []
  const patches: Patch[] = []
  const saved: string[] = []
  const refused = new Set<string>()
  let rev = 0
  const save = (id: string) => drafts.set(id, `rev-${++rev}`)
  const answer = (path: string, body: {id?: string; mutations?: Mutation[]}): [number, object] => {
    if (path.includes('/schemas/')) return [200, {}]
    if (path.includes('/publish-review/')) {
      calls.push('review')
      if (kind === 'today, edited before publish') save(body.id!)
      if (kind.startsWith('today') || kind === 'next without reviews') return [404, {}]
      if (kind === 'edited before review') save(body.id!)
      return [200, {draftRevision: drafts.get(body.id!), review: `signed:${body.id}:${drafts.get(body.id!)}`}]
    }
    const publishing = body.mutations!.find((m) => m.publish)?.publish
    calls.push(publishing ? 'publish' : 'write')
    if (kind === 'edited after review' && publishing) save(publishing.id)
    const results: object[] = []
    const accepted: Publish[] = []
    for (const {createOrReplace, patch, publish} of body.mutations!) {
      if (createOrReplace) {
        save(createOrReplace._id)
        saved.push(drafts.get(createOrReplace._id)!)
        results.push({id: `drafts.${createOrReplace._id}`, document: {_rev: drafts.get(createOrReplace._id)}})
      }
      if (patch && patch.ifRevisionID !== drafts.get(patch.id)) return [412, {error: {code: 'precondition_failed'}}]
      if (patch) patches.push(patch), save(patch.id)
      if (!publish) continue
      const approval = publish.publishApproval
      if (!kind.startsWith('today') && !approval) return [428, {error: {code: 'publish_approval_required'}}]
      if (approval && (approval.confirm !== true || approval.review !== `signed:${publish.id}:${drafts.get(publish.id)}`)) return [409, {error: {code: 'publish_review_stale'}}]
      accepted.push(publish)
    }
    published.push(...accepted)
    return [200, {results}]
  }
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const step = `${req.url} ${Object.keys(body.mutations?.at(-1) ?? {})}`
    const busy = busyOnce && !refused.has(step)
    refused.add(step)
    const [status, reply] = busy ? [429, {error: {code: 'rate_limited'}}] : answer(req.url!, body)
    res.writeHead(status, {'content-type': 'application/json', ...(busy && {'retry-after': '1'})}).end(JSON.stringify(reply))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.close() })
  return {origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, published, calls, patches, saved}
}

const seeders = {
  'app/e2e/seed.ts': async (t: TestContext, origin: string) => {
    const prior = process.env
    process.env = {...prior, BARKPARK_URL: origin, BARKPARK_WORKSPACE: 'barkever-test', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: dataset, BARKEVER_E2E_BARKPARK_TOKEN: 'made-up'}
    t.after(() => { process.env = prior })
    await seed(dataset)
  },
  'scripts/seed-fixtures.mjs': async (t: TestContext, origin: string) => {
    const home = mkdtempSync(join(tmpdir(), 'barkever-seed-428-'))
    t.after(() => rmSync(home, {recursive: true, force: true}))
    mkdirSync(join(home, '.config', 'barkpark'), {recursive: true})
    writeFileSync(join(home, '.config', 'barkpark', 'config.json'), JSON.stringify({server: origin, token: 'made-up'}))
    await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--no-warnings', script], {env: {...process.env, HOME: home}, timeout: 10_000})
  },
}

test('every e2e file publishes through write-and-publish.ts', () => {
  const folder = fileURLToPath(new URL('.', import.meta.url))
  const files = readdirSync(folder, {recursive: true, encoding: 'utf8'}).filter((file) => file.endsWith('.ts') && !file.startsWith('write-and-publish'))
  assert.deepEqual(files.filter((file) => /\bpublish: ?\{/.test(readFileSync(join(folder, file), 'utf8'))), [])
})

const ids = fixtures().map((d) => d._id)

for (const [name, run] of Object.entries(seeders)) {
  test(`${name} publishes every fixture on today's Barkpark, with the publish it always sent`, async (t) => {
    const server = await barkpark(t, 'today')
    await run(t, server.origin)
    assert.deepEqual(server.published, fixtures().map((d) => ({id: d._id, type: d._type})))
    assert.deepEqual(server.patches.map(({id, set, ifRevisionID}) => [id, set, ifRevisionID]), ids.map((id, i) => [id, {}, server.saved[i]]))
  })

  test(`${name} refuses to publish a draft someone else changed on today's Barkpark`, async (t) => {
    const server = await barkpark(t, 'today, edited before publish')
    await assert.rejects(run(t, server.origin), /Someone else changed a document while it was being seeded \(412\)\. Stopped/)
    assert.deepEqual(server.calls, ['write', 'review', 'publish'])
    assert.deepEqual(server.published, [])
  })

  for (const kind of ['today', 'next'] as const) {
    test(`${name} waits out a 429 at every step on the ${kind} Barkpark and publishes every fixture once`, async (t) => {
      const server = await barkpark(t, kind, true)
      await run(t, server.origin)
      assert.deepEqual(server.published.map((p) => p.id), ids)
    })
  }

  test(`${name} publishes every fixture, each with its own review, on a Barkpark that answers 428 without one`, async (t) => {
    const server = await barkpark(t, 'next')
    await run(t, server.origin)
    assert.deepEqual(server.published.map((p) => p.id), ids)
    assert.ok(server.published.every((p) => p.ifRevisionID && p.publishApproval?.review === `signed:${p.id}:${p.ifRevisionID}`))
  })

  test(`${name} stops on a 428 and says why`, async (t) => {
    const server = await barkpark(t, 'next without reviews')
    await assert.rejects(run(t, server.origin), /wants a publish review before it publishes \(428\)\. Stopped/)
    assert.deepEqual(server.calls, ['write', 'review', 'publish'])
    assert.deepEqual(server.published, [])
  })

  test(`${name} stops before publishing a version it did not write`, async (t) => {
    const server = await barkpark(t, 'edited before review')
    await assert.rejects(run(t, server.origin), /Someone else changed fx-nb-inbox while it was being seeded\. Stopped/)
    assert.deepEqual(server.calls, ['write', 'review'])
    assert.deepEqual(server.published, [])
  })

  test(`${name} stops when a document changes after its review, without trying again`, async (t) => {
    const server = await barkpark(t, 'edited after review')
    await assert.rejects(run(t, server.origin), /Someone else changed a document while it was being seeded \(409\)\. Stopped/)
    assert.equal(server.calls.filter((c) => c === 'publish').length, 1)
    assert.equal(server.calls.at(-1), 'publish')
    assert.deepEqual(server.published, [])
  })
}

type Reply = {status: number; retryAfter?: string; takes?: number; hangs?: boolean}

function fakeJob(replies: Reply[], capMs = 60_000) {
  let now = 0
  const sent: string[] = []
  const said: string[] = []
  const waits: number[] = []
  const limits: number[] = []
  let limit: AbortController
  const post: Post = async (path, body, signal) => {
    const {status, retryAfter, takes = 0, hangs} = replies[Math.min(sent.length, replies.length - 1)]!
    sent.push(`${path} ${JSON.stringify(body)}`)
    now += takes
    if (hangs) limit.abort()
    signal.throwIfAborted()
    return Response.json({results: [{document: {_rev: 'r1'}}], draftRevision: 'r1', review: 'signed'}, {status, headers: retryAfter ? {'retry-after': retryAfter} : {}})
  }
  const clock = {
    now: () => now,
    pause: async (ms: number) => void (waits.push(ms), (now += ms)),
    deadline: (ms: number) => (limits.push(ms), (limit = new AbortController()).signal),
    say: (line: string) => void said.push(line),
  }
  return {send: oneJob(post, capMs, clock), sent, said, waits, limits}
}

const failure = (work: Promise<unknown>) => work.then(() => undefined, (e: Error) => e.message)

async function seedOne(replies: Reply[], capMs?: number) {
  const job = fakeJob(replies, capMs)
  return {...job, error: await failure(writeAndPublish(job.send, dataset, [{_id: 'a', _type: 'note'}]))}
}

const ok = {status: 200}
const busy: Reply = {status: 429, retryAfter: '7'}

for (const [step, replies] of Object.entries({write: [busy, ok], review: [ok, busy, ok], publish: [ok, ok, busy, ok]})) {
  const at = replies.indexOf(busy)

  test(`a 429 on the ${step} waits as long as Retry-After says, says so, and sends the very same request again`, async () => {
    const {sent, said, waits, error} = await seedOne(replies)
    assert.equal(error, undefined)
    assert.equal(sent.length, 4)
    assert.equal(sent[at], sent[at + 1])
    assert.deepEqual(waits, [7000])
    assert.match(said.join(), /\(429\)\. Waiting 7 s/)
  })

  test(`a ${step} that never answers is cut off and never sent again, for it may have been carried out`, async () => {
    const {sent, waits, error} = await seedOne(replies.map((r) => (r === busy ? {status: 200, hangs: true} : r)))
    assert.equal(sent.length, at + 1)
    assert.deepEqual(waits, [])
    assert.match(error!, /did not answer within 60 s\. It may still have carried out the request, so the request is not sent again/)
    assert.doesNotMatch(error!, /nothing in this batch was published/)
  })

  for (const status of [409, 412, 428, 500, 503]) {
    test(`a ${status} on the ${step} is never sent again, even with a Retry-After`, async () => {
      const {sent, waits, error} = await seedOne(replies.map((r) => (r === busy ? {status, retryAfter: '7'} : r)))
      assert.equal(sent.length, at + 1)
      assert.deepEqual(waits, [])
      assert.match(error!, new RegExp(String(status)))
    })
  }
}

test('only whole seconds from 1 up count as a Retry-After; anything else stops at once', async () => {
  for (const retryAfter of [undefined, '0', '-5', '0.001', '1.5', '1e1', '0x10', '+3', 'soon', 'Tue, 22 Dec 2026 20:00:00 GMT']) {
    const {sent, waits, error} = await seedOne([{status: 429, retryAfter}, ok])
    assert.equal(sent.length, 1, retryAfter)
    assert.deepEqual(waits, [])
    assert.match(error!, /\(429\) and did not say how many seconds to wait\. Stopped/)
  }
})

test('the same request goes out at most ten times', async () => {
  const {sent, waits, error} = await seedOne([{status: 429, retryAfter: '1'}])
  assert.equal(sent.length, 10)
  assert.equal(waits.length, 9)
  assert.match(error!, /429 to the same request 10 times\. Stopped/)
})

test('one cap covers every request of a job, and slow answers count as well as waits', async () => {
  const {send, sent, waits, limits} = fakeJob([{status: 200, takes: 12_000}, {status: 429, retryAfter: '5', takes: 1_000}, {status: 200, takes: 1_000}, {status: 429, retryAfter: '1', takes: 500}], 20_000)
  await send('/a', {})
  await send('/b', {})
  assert.match((await failure(send('/c', {})))!, /asks for 1 s of waiting \(429\), but the whole job may take 20 s, and less than that is left\. Stopped/)
  assert.equal(sent.length, 4)
  assert.deepEqual(waits, [5_000])
  assert.deepEqual(limits, [20_000, 8_000, 2_000, 1_000])
})

test('a job whose time is up sends nothing more and says why', async () => {
  const {send, sent} = fakeJob([{status: 200, takes: 20_000}], 20_000)
  await send('/a', {})
  assert.match((await failure(send('/b', {})))!, /the whole job may take 20 s, and that time is up\. Stopped/)
  assert.equal(sent.length, 1)
})

test('a real request that never answers, or stops halfway, is cut off at the cap', {timeout: 5_000}, async (t) => {
  let requests = 0
  const server = createServer((req, res) => {
    requests++
    if (req.url === '/halfway') res.writeHead(200).write('{"results":')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  for (const path of ['/silent', '/halfway']) {
    const send = oneJob((path, body, signal) => fetch(origin + path, {method: 'POST', body: JSON.stringify(body), signal}), 200)
    assert.match((await failure(send(path, {})))!, /did not answer within 1 s/)
  }
  assert.equal(requests, 2)
})

test('every test data request has a time limit, its own or the one it was given', async (t) => {
  const prior = process.env
  process.env = {BARKPARK_URL: 'http://127.0.0.1:8123', BARKEVER_E2E_BARKPARK_TOKEN: 'made-up'}
  t.after(() => { process.env = prior })
  const signals: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => (signals.push(init.signal), new Response()))
  const limits: number[] = []
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (limits.push(ms), timeout(ms)))
  const mine = new AbortController().signal
  await bp(`/v1/data/query/${dataset}/note`)
  await bp(`/v1/data/query/${dataset}/note`, {signal: mine})
  assert.ok(signals[0] instanceof AbortSignal)
  assert.equal(signals[1], mine)
  assert.equal(limits[0], 60_000)
})

test('each cap ends before the test or CI step it runs in', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const ms = (path: string, found: RegExp) => Number(found.exec(read(path))![1]!.replaceAll('_', ''))
  const limit = /\btimeout: ([\d_]+)/
  const inTests = [ms('playwright.config.ts', limit), ms('j06-plan.spec.ts', limit), ms('j06-tick.spec.ts', limit)]
  assert.ok(IN_TEST_CAP_MS * 2 < Math.min(...inTests), String(inTests))
  assert.ok(SEED_CAP_MS < ms('reload-history.spec.ts', /setTimeout\(([\d_]+)/))
  assert.ok(SEED_CAP_MS <= 30 * 60_000 / 10)
})
