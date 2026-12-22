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
import {writeAndPublish, type Post} from './write-and-publish.ts'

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
        results.push({id: `drafts.${createOrReplace._id}`, document: {_rev: drafts.get(createOrReplace._id)}})
      }
      if (patch && patch.ifRevisionID !== drafts.get(patch.id)) return [412, {error: {code: 'precondition_failed'}}]
      if (patch) save(patch.id)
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
  return {origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, published, calls}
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

type Reply = {status: number; retryAfter?: string}

async function seedOne(replies: Reply[]) {
  const sent: string[] = []
  const said: string[] = []
  const waits: number[] = []
  const post: Post = async (path, body) => {
    const {status, retryAfter} = replies[Math.min(sent.length, replies.length - 1)]!
    sent.push(`${path} ${JSON.stringify(body)}`)
    return Response.json({results: [{document: {_rev: 'r1'}}], draftRevision: 'r1', review: 'signed'}, {status, headers: retryAfter ? {'retry-after': retryAfter} : {}})
  }
  const clock = {pause: async (ms: number) => void waits.push(ms), say: (line: string) => void said.push(line)}
  const error = await writeAndPublish(post, dataset, [{_id: 'a', _type: 'note'}], clock).then(() => undefined, (e: Error) => e.message)
  return {sent, said, waits, error}
}

const ok = {status: 200}
const busy = {status: 429, retryAfter: '7'}

for (const [step, replies] of Object.entries({write: [busy, ok], review: [ok, busy, ok], publish: [ok, ok, busy, ok]})) {
  test(`a 429 on the ${step} waits as long as Retry-After says, says so, and sends the very same request again`, async () => {
    const {sent, said, waits, error} = await seedOne(replies)
    const at = replies.indexOf(busy)
    assert.equal(error, undefined)
    assert.equal(sent.length, 4)
    assert.equal(sent[at], sent[at + 1])
    assert.deepEqual(waits, [7000])
    assert.match(said.join(), /\(429\)\. Waiting 7 s/)
  })

  for (const status of [409, 412, 428, 500, 503]) {
    test(`a ${status} on the ${step} is never sent again, even with a Retry-After`, async () => {
      const {sent, waits, error} = await seedOne(replies.map((r) => (r === busy ? {status, retryAfter: '7'} : r)))
      assert.equal(sent.length, replies.indexOf(busy) + 1)
      assert.deepEqual(waits, [])
      assert.match(error!, new RegExp(String(status)))
    })
  }
}

test('a Barkpark that stays busy is given up after two minutes, and one that names no wait or too long a wait at once', async () => {
  const forever = await seedOne([{status: 429, retryAfter: '50'}])
  assert.deepEqual(forever.waits, [50_000, 50_000])
  assert.match(forever.error!, /still takes no more writes \(429\).*Stopped/)
  for (const retryAfter of [undefined, '0', '-5', 'soon', '3600']) {
    const {sent, waits, error} = await seedOne([{status: 429, retryAfter}])
    assert.equal(sent.length, 1)
    assert.deepEqual(waits, [])
    assert.match(error!, /\(429\)/)
  }
})
