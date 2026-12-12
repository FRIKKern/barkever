import '../chaos/hooks.ts'
import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createServer, type IncomingMessage} from 'node:http'
import {registerHooks} from 'node:module'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {board} from '../lib/board.ts'
import {fromMarkdown} from '../lib/markdown-in.ts'
import {toNote} from '../lib/note-docs.ts'
import {shelve} from '../lib/notebooks.ts'
import {newDevice, use} from '../chaos/fake-db.ts'
import {answer} from '../chaos/fake-remote.ts'
import type {ServerDoc} from './sync.ts'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './session' && /\/server\/(barkpark|sync)\.ts$/.test(context.parentURL ?? '')) {
      return {url: 'data:text/javascript,export const sessionToken = () => "fixture-session", sharedToken = () => false, movedFrom = async () => undefined', shortCircuit: true}
    }
    return next(specifier, context)
  },
})
const {docsById, listen, manifest, mutate} = await import('./sync.ts')
const {push} = await import('../sync/push.ts')
const {createNote, editBody, tick} = await import('../replica/local.ts')
hooks.deregister()

type Seen = {method: string; path: string; body: string}

const read = (req: IncomingMessage) => new Promise<string>((done, fail) => {
  let body = ''
  req.setEncoding('utf8').on('data', (chunk: string) => { body += chunk }).on('end', () => done(body)).on('error', fail)
})

async function fakeBarkpark(t: TestContext) {
  const seen: Seen[] = []
  const stored: ServerDoc[] = []
  const server = createServer(async (req, res) => {
    const body = await read(req)
    const path = (req.url ?? '').split('?', 1)[0]
    seen.push({method: req.method ?? 'GET', path, body})
    const reply = (status: number, json: unknown) => res.writeHead(status, {'content-type': 'application/json'}).end(JSON.stringify(json))
    if (/\/v1\/data\/query\//.test(path)) {
      const type = path.split('/').at(-1)
      const documents = stored.filter((d) => d._type === type)
      return reply(200, {result: {documents, hasMore: false, total: documents.length}})
    }
    if (!/\/v1\/data\/mutate\//.test(path)) return reply(404, {error: {code: 'not_found'}})
    const results = (JSON.parse(body).mutations as Record<string, Record<string, unknown>>[]).map((m) => {
      const [[operation, write]] = Object.entries(m)
      const rev = `r${seen.length}`
      if (operation === 'create') {
        const doc = {...write, _rev: rev} as ServerDoc
        stored.push(doc)
        return {id: doc._id, operation, document: doc}
      }
      const at = stored.findIndex((d) => d._id === write.id)
      stored[at] = {...stored[at], ...(write.set as object), _rev: rev}
      return {id: stored[at]._id, operation, document: stored[at]}
    })
    reply(200, {results})
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise<void>((done) => {
    server.closeAllConnections()
    server.close(() => done())
  }))
  const {port} = server.address() as AddressInfo
  return {origin: `http://127.0.0.1:${port}`, seen, stored}
}

function plantGuerrilla(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'bv-board-target-'))
  t.after(() => rmSync(home, {recursive: true, force: true}))
  const board = {workspace: 'guerrilla', project: 'default', board: 'guerrilla', server: 'https://guerrilla.barkpark.invalid'}
  for (const dir of ['bp', 'barkpark']) {
    mkdirSync(join(home, '.config', dir), {recursive: true})
    writeFileSync(join(home, '.config', dir, 'config.json'), JSON.stringify({...board, known_servers: [board]}))
  }
  return {
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    BP_WORKSPACE: 'guerrilla',
    BP_PROJECT: 'guerrilla',
    BP_BOARD: 'guerrilla',
    BARKPARK_BOARD: 'guerrilla',
  }
}

function withEnv(t: TestContext, env: NodeJS.ProcessEnv) {
  const prior = process.env
  process.env = env
  t.after(() => { process.env = prior })
}

const SCOPED = /^\/w\/barkever\/p\/default\/v1\/data\/(?:mutate|query)\/fixtures(?:\/note|\/notebook)?$/

test('a checklist task Barkever creates reaches a real HTTP Barkpark only under barkever/default, whatever bp config says', async (t) => {
  const barkpark = await fakeBarkpark(t)
  withEnv(t, {...plantGuerrilla(t), BARKPARK_URL: barkpark.origin})
  use(newDevice('dev-board-target'))
  answer({mutate, docs: docsById, manifest})

  const {blocks} = fromMarkdown('- [ ] Pack the tent\n', {fallback: 'Trip', id: () => 'list-1', resolve: () => undefined})
  await createNote({id: 'trip', notebook: 'nb-inbox', blockId: 'p1', title: 'Trip'})
  await editBody('trip', [{id: 'p1', type: 'paragraph'}], blocks)
  await push()
  const tasks = () => board(barkpark.stored.map(toNote), shelve([]), () => undefined).columns.flatMap((c) => c.cards.flatMap((card) => card.tasks))
  assert.deepEqual(tasks().map((x) => [x.text, x.done]), [['Pack the tent', false]])
  await tick('trip', tasks()[0].box)
  await push()
  assert.deepEqual(tasks().map((x) => [x.text, x.done]), [['Pack the tent', true]])

  const writes = barkpark.seen.filter((s) => s.method === 'POST')
  assert.ok(writes.length >= 2, JSON.stringify(barkpark.seen.map((s) => s.path)))
  for (const s of barkpark.seen) {
    assert.match(s.path, SCOPED)
    assert.doesNotMatch(s.path + s.body, /guerrilla|\/v1\/tasks/)
  }
  assert.deepEqual(barkpark.stored.map((d) => d._type), ['note'])
})

test('a guerrilla workspace or project in Barkever’s own env is refused before any request reaches Barkpark', async (t) => {
  const barkpark = await fakeBarkpark(t)
  const note = {_id: 'trip', _type: 'note', body: {blocks: []}}
  for (const [key, value, refusal] of [
    ['BARKPARK_WORKSPACE', 'guerrilla', /BARKPARK_WORKSPACE to barkever/],
    ['BARKPARK_PROJECT', 'guerrilla', /BARKPARK_PROJECT to default/],
    ['BARKPARK_URL', `${barkpark.origin}/w/guerrilla/p/default`, /server origin/],
    ['BARKPARK_DATASET', '../../../w/guerrilla/p/default/v1/tasks', /BARKPARK_DATASET/],
  ] as const) {
    await t.test(`${key}=${value}`, async (t) => {
      withEnv(t, {...plantGuerrilla(t), BARKPARK_URL: barkpark.origin, [key]: value})
      await assert.rejects(mutate([{create: note}]), refusal)
      await assert.rejects(docsById('note', ['trip']), refusal)
      await assert.rejects(listen(null, 'fixture-replica', new AbortController().signal), refusal)
    })
  }
  await t.test('BARKEVER_E2E=1 with BARKPARK_WORKSPACE=guerrilla', async (t) => {
    withEnv(t, {BARKPARK_URL: barkpark.origin, BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'guerrilla', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'e2e-20261211000000-111'})
    await assert.rejects(mutate([{create: note}]), /barkever-test/)
  })
  assert.deepEqual(barkpark.seen, [])
})
