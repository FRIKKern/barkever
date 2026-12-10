import {strict as assert} from 'node:assert'
import {fork, spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {createServer, type AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, test, type TestContext} from 'node:test'
import {freePort, HOST} from './port.ts'
import {PARENT_WATCH, fakeBin, until} from './ai/fakes.ts'
import {modelTestGuardOptions} from './ai/model-test-env.cjs'

const FIXTURE = new URL('../test/hanging-fakes.ts', import.meta.url).pathname
const FAKES = new URL('./ai/fakes.ts', import.meta.url).pathname
const MAKES_DIRS = new URL('../test/makes-dirs.ts', import.meta.url).pathname
const SERVER = new URL('./server.ts', import.meta.url).href
const READY_MS = 30_000
const GONE_MS = 10_000
const root = mkdtempSync(join(tmpdir(), 'barkever-orphans-'))
const {NODE_TEST_CONTEXT, ...outside} = process.env
const ps = () => spawnSync('ps', ['-Ao', 'pid=,ppid=,command='], {encoding: 'utf8'}).stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((l) => l.length > 2)
const alive = (dir: string) => ps().filter(([, , ...cmd]) => cmd.join(' ').includes(dir)).map(([pid]) => Number(pid))
const orphaned = () => ps().filter(([, ppid, ...cmd]) => ppid === '1' && cmd.join(' ').includes(FIXTURE)).map(([pid]) => Number(pid))
const sleeper = spawn('node', ['--require', PARENT_WATCH, '-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'})
sleeper.unref()
after(() => {
  for (const pid of [...alive(root), ...orphaned(), sleeper.pid!]) spawnSync('kill', ['-9', String(pid)])
  rmSync(root, {recursive: true, force: true})
})

function serverFixture(source: string) {
  const dist = mkdtempSync(join(root, 'server-'))
  mkdirSync(join(dist, 'server'))
  writeFileSync(join(dist, 'package.json'), '{"type":"module"}')
  writeFileSync(join(dist, 'server', 'server.js'), source)
  const worker = join(dist, 'worker.mjs')
  writeFileSync(worker, WORKER)
  return {dist, worker}
}

const HTTP_FIXTURE = 'setInterval(() => {}, 1000); export default {fetch: () => new Response("synthetic server")}'
const WORKER = `
import {EventEmitter} from 'node:events'
import {Server} from 'node:net'
const parent = new EventEmitter()
parent.postMessage = (m) => process.send?.(m)
process.on('message', (data) => parent.emit('message', {data}))
process.parentPort = parent
const emit = Server.prototype.emit
let reportedBusy = false
Server.prototype.emit = function(event, ...args) {
  if (!reportedBusy && event === 'error' && args[0]?.code === 'EADDRINUSE') {
    reportedBusy = true
    process.send?.({busy: true})
  }
  return emit.call(this, event, ...args)
}
await import(process.argv.pop())
`
const FORK_OPTIONS = {env: {NODE_OPTIONS: modelTestGuardOptions}, execArgv: ['--experimental-strip-types'], silent: true}

function forkFixture(t: TestContext, script: string, args: string[]) {
  const child = fork(script, args, FORK_OPTIONS)
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') })
  return {child, exited: once(child, 'exit')}
}

async function occupyPort(t: TestContext) {
  const blocker = createServer()
  blocker.listen(0, HOST)
  await once(blocker, 'listening')
  t.after(() => { if (blocker.listening) blocker.close() })
  return {blocker, port: (blocker.address() as AddressInfo).port}
}

test('server startup reports a broken bundle and exits even when its import opened a handle', {timeout: 5000}, async (t) => {
  const {dist, worker} = serverFixture('setInterval(() => {}, 1000); throw new Error("synthetic startup failure")')
  const {child, exited} = forkFixture(t, worker, [String(await freePort()), dist, SERVER])
  const [message] = await once(child, 'message')
  assert.deepEqual(message, {error: 'synthetic startup failure'})
  assert.deepEqual(await exited, [1, null])
})

test('a bundle without a fetch handler fails startup before binding', {timeout: 5000}, async (t) => {
  const {dist, worker} = serverFixture('export default {}')
  const {child, exited} = forkFixture(t, worker, [String(await freePort()), dist, SERVER])
  const [message] = await once(child, 'message')
  assert.deepEqual(message, {error: 'The bundled Barkever server has no fetch handler.'})
  assert.deepEqual(await exited, [1, null])
})

test('a bundle stuck importing reports the startup deadline and exits', {timeout: 22_000}, async (t) => {
  const {dist, worker} = serverFixture('setInterval(() => {}, 1000); await new Promise(() => {})')
  const {child, exited} = forkFixture(t, worker, [String(await freePort()), dist, SERVER])
  const [message] = await once(child, 'message')
  assert.deepEqual(message, {error: 'The Barkever server took too long to start.'})
  assert.deepEqual(await exited, [1, null])
})

test('the server retries a lost bind and serves on the same port after it is released', {timeout: 5000}, async (t) => {
  const {blocker, port} = await occupyPort(t)
  const {dist, worker} = serverFixture(HTTP_FIXTURE)
  const {child, exited} = forkFixture(t, worker, [String(port), dist, SERVER])
  const [conflict] = await once(child, 'message')
  assert.deepEqual(conflict, {busy: true})
  const ready = once(child, 'message')
  blocker.close()
  const origin = 'http://' + HOST + ':' + port
  const [report] = await ready
  assert.equal(new URL(report.ready).origin, origin)
  const response = await fetch(origin, {signal: AbortSignal.timeout(2000)})
  assert.equal(await response.text(), 'synthetic server')
  child.kill('SIGTERM')
  assert.deepEqual(await exited, [0, null])
})

test('a persistently occupied port is reported and the failed server exits', {timeout: 12_000}, async (t) => {
  const {blocker, port} = await occupyPort(t)
  const {dist, worker} = serverFixture(HTTP_FIXTURE)
  const {child, exited} = forkFixture(t, worker, [String(port), dist, SERVER])
  const messages: {error?: string; ready?: string}[] = []
  child.on('message', (message) => messages.push(message as (typeof messages)[number]))
  assert.deepEqual(await exited, [1, null])
  assert.ok(messages.some((message) => message.error?.includes('Port ' + port + ' is used by another app.')))
  assert.equal(messages.some((message) => message.ready), false)
  assert.equal(blocker.listening, true)
})

for (const stop of ['exit', 'SIGTERM'] as const) {
  test('the loopback server releases its port when its parent stops via ' + stop, {timeout: 12_000}, async (t) => {
    const {dist, worker} = serverFixture(HTTP_FIXTURE)
    const port = await freePort()
    const launcher = join(dist, 'launcher.mjs')
    writeFileSync(launcher, `
      import {fork} from 'node:child_process'
      const child = fork(process.argv[2], process.argv.slice(3), {stdio: ['ignore', 'ignore', 'ignore', 'ipc']})
      child.on('message', (m) => { if (m.ready) process.send({ready: m.ready, pid: child.pid}) })
      process.on('message', () => process.exit(17))
    `)
    const {child, exited} = forkFixture(t, launcher, [worker, String(port), dist, SERVER])
    const [report] = await once(child, 'message')
    assert.equal(new URL(report.ready).origin, 'http://' + HOST + ':' + port)
    assert.ok(alive(dist).includes(report.pid))
    if (stop === 'exit') child.send({exit: true})
    else child.kill(stop)
    assert.deepEqual(await exited, stop === 'exit' ? [17, null] : [null, 'SIGTERM'])
    assert.ok(await until(() => alive(dist).length === 0, GONE_MS), 'the child survived its launcher')
    const rebound = createServer()
    rebound.listen(port, HOST)
    t.after(() => { if (rebound.listening) rebound.close() })
    await once(rebound, 'listening')
  })
}

for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
  test(`fake claude and codex that hang die with their test, whether it fails, times out or passes, and with their run when it gets ${signal}`, {timeout: 60_000}, async (t) => {
    const dir = mkdtempSync(join(root, `${signal}-`))
    const run = spawn('node', ['--require', PARENT_WATCH, '--test', '--experimental-strip-types', FIXTURE], {env: {...outside, TMPDIR: `${dir}/`}, stdio: ['ignore', 'pipe', 'ignore']})
    t.after(() => run.kill('SIGKILL'))
    let out = ''
    run.stdout.on('data', (d) => (out += d))
    const exited = new Promise((done) => run.on('exit', done))
    await until(() => out.includes('still running, fakes trapped'), READY_MS)
    assert.match(out, /\nnot ok 1 - fails while its fakes hang\n[\s\S]*\nnot ok 2 - times out[\s\S]*\nok 3 - passes before/)
    await until(() => alive(dir).length <= 2, GONE_MS)
    assert.equal(alive(dir).length, 2, 'only the running test keeps its two fakes')
    run.kill(signal)
    await exited
    await until(() => alive(dir).length === 0, GONE_MS)
    assert.deepEqual(alive(dir), [], `no fake outlives a run that got ${signal}`)
  })
}

test('a test that made a fake-bin ends without touching a process that does not run from it', async () => {
  fakeBin()
})

test('the process left alone is still running', () => {
  assert.match(spawnSync('ps', ['-o', 'stat=', '-p', String(sleeper.pid)], {encoding: 'utf8'}).stdout, /^[^Z\s]/)
})

test('fakeBin outside node:test registers no hook, so a Playwright worker gets no test harness', () => {
  const run = spawnSync('node', ['--experimental-strip-types', '--input-type=module', '-e', `const {fakeBin} = await import(${JSON.stringify(FAKES)}); fakeBin(); console.log('made')`], {env: {...outside, TMPDIR: `${root}/`}, encoding: 'utf8'})
  assert.deepEqual([run.status, run.stdout.trim()], [0, 'made'])
})

test('a hang fake whose parent is gone before it loads still exits', async () => {
  const fake = fakeBin({codex: 'hang'})
  spawnSync('sh', ['-c', `node -e 'require(process.argv[1]).hangs("codex")' ${join(fake.dir, 'answer.cjs')} &`], {stdio: 'ignore'})
  assert.ok(await until(() => !!fake.trapped().codex, READY_MS), `the fake never loaded in ${READY_MS / 1000} s`)
  await until(() => alive(fake.dir).length === 0, GONE_MS)
  assert.deepEqual(alive(fake.dir), [])
})

test('a test file whose runner is gone before it loads fakes.ts still exits', async () => {
  const mark = join(root, 'late-loader')
  spawnSync('sh', ['-c', `NODE_TEST_CONTEXT=child node --experimental-strip-types -e 'import(process.argv[1]).then(() => require("node:fs").writeFileSync(process.argv[2], "")); setInterval(() => {}, 1000)' ${FAKES} ${mark} &`], {stdio: 'ignore', env: outside})
  assert.ok(await until(() => existsSync(mark), READY_MS), `the loader never loaded fakes.ts in ${READY_MS / 1000} s`)
  await until(() => alive(mark).length === 0, GONE_MS)
  assert.deepEqual(alive(mark), [])
})

for (const fails of [false, true]) {
  test(`a plain node --test run that ${fails ? 'fails' : 'passes'} leaves no barkever-* dir in its TMPDIR, with no own-tmp around it`, () => {
    const dir = mkdtempSync(join(root, 'plain-'))
    const run = spawnSync('node', ['--test', '--experimental-strip-types', MAKES_DIRS], {env: {...outside, TMPDIR: `${dir}/`, ...(fails && {PLANT_FAILURE: '1'})}, encoding: 'utf8'})
    assert.equal(run.status, fails ? 1 : 0, run.stdout)
    assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('barkever-')), [])
  })
}
