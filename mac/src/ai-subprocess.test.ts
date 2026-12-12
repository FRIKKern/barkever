import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {test, type TestContext} from 'node:test'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {budget} from './ai/budget.ts'
import {claude} from './ai/claude.ts'
import {codex, GRACE_MS} from './ai/codex.ts'
import {firstAnswer, SPENT} from './ai/first-answer.ts'
import type {Call, Provider} from './ai/provider.ts'
import {aiSwitch} from './ai/switch.ts'
import {allowUnitTestCli} from './ai/test-cli.mjs'

const request = {system: '', prompt: 'Synthetic prompt', schema: {}, timeoutMs: 5000}

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'barkever-ai-subprocess-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  return dir
}

const credentialGuard = fileURLToPath(new URL('./ai/model-test-env.cjs', import.meta.url))
const networkGuard = fileURLToPath(new URL('./ai/model-test-network.cjs', import.meta.url))

function fake(t: TestContext, cli: 'claude' | 'codex', script: string, interpreter = '/usr/bin/env node') {
  const dir = temp(t)
  const cwd = join(dir, 'cwd')
  mkdirSync(cwd)
  mkdirSync(join(dir, '.codex'))
  writeFileSync(join(dir, '.codex', 'auth.json'), '{"auth_mode":"synthetic"}')
  const bin = join(dir, cli)
  writeFileSync(bin, `#!${interpreter}
const {credentialRefusal} = require(${JSON.stringify(credentialGuard)})
require(${JSON.stringify(networkGuard)})
const credential = credentialRefusal(process.argv.slice(2))
if (credential) {
  console.error('fake ${cli}: refused, ' + credential)
  process.exit(1)
}
const fs = require('node:fs')
const dir = __dirname
const write = (name, data) => fs.writeFileSync(dir + '/' + name, String(data))
const split = (stream, text) => {
  const bytes = Buffer.from(text)
  const cut = bytes.indexOf(0xf0) + 2
  stream.write(bytes.subarray(0, cut))
  setTimeout(() => stream.write(bytes.subarray(cut)), 50)
}
${script}
`, {mode: 0o700})
  allowUnitTestCli(bin)
  const call: Call = {...request, cwd, env: {HOME: dir, PATH: dirname(process.execPath)}}
  return {dir, bin, call, provider: {claude, codex}[cli](bin)}
}

const completion = JSON.stringify({type: 'turn.completed', usage: {input_tokens: 3, output_tokens: 2}})

test('Codex decodes split UTF-8 in a final failure event without a newline', async (t) => {
  const cli = fake(t, 'codex', `
    process.stdout.write('{"type":"thread.started"}\\r\\n \\n')
    split(process.stdout, '{"type":"turn.failed","error":{"message":"No access 🐚"}}')
  `)
  await assert.rejects(cli.provider.run(cli.call), /^Error: No access 🐚$/)
})

test('Codex processes a final completion line after stderr closes', async (t) => {
  const cli = fake(t, 'codex', `
    process.stderr.end()
    const prompt = fs.readFileSync(0, 'utf8')
    fs.writeFileSync('answer.json', JSON.stringify({prompt}))
    process.stdout.write('{"type":"thread.started"}\\n  \\r\\n')
    process.stdout.write(${JSON.stringify(completion.slice(0, 18))})
    setTimeout(() => process.stdout.write(${JSON.stringify(completion.slice(18))}), 20)
  `)
  assert.deepEqual(await cli.provider.run(cli.call), {data: {prompt: request.prompt}, model: 'codex', tokens: 5, costUsd: null})
})

test('Codex preserves exit and split stderr when stdout closes with broken NDJSON', async (t) => {
  const cli = fake(t, 'codex', `
    process.stdout.end('{"type":')
    split(process.stderr, 'CLI rejected 🐚')
    process.exitCode = 7
  `)
  await assert.rejects(cli.provider.run({...cli.call, prompt: 'x'.repeat(1_000_000)}), /^Error: codex exited with 7: CLI rejected 🐚$/)
})

for (const [name, output, answer, error] of [
  ['empty stream', '', '', /codex stopped before the turn completed/],
  ['malformed event', 'null\n', '', /codex emitted malformed JSON events/],
  ['missing usage', '{"type":"turn.completed"}', '{}', /codex reported invalid token usage/],
  ['missing answer', completion, '', /codex stopped without an answer file/],
  ['malformed answer', completion, '{', /codex answer file is malformed/],
] as const) {
  test(`Codex reports ${name}`, async (t) => {
    const cli = fake(t, 'codex', `
      if (${JSON.stringify(answer)}) fs.writeFileSync('answer.json', ${JSON.stringify(answer)})
      process.stdout.end(${JSON.stringify(output)})
    `)
    await assert.rejects(cli.provider.run(cli.call), error)
  })
}

function claudeReply({beforeResult = '', usage = {input_tokens: 3, output_tokens: 2}, emitResult = 'split(process.stdout, result)'}: {
  beforeResult?: string; usage?: object; emitResult?: string
} = {}) {
  const result = {
    type: 'result', subtype: 'success', is_error: false, result: '', structured_output: {text: 'Shell 🐚'},
    session_id: 'synthetic', duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage,
  }
  return `
require('node:readline').createInterface({input: process.stdin}).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    process.stdout.write(JSON.stringify({type: 'control_response', response: {
      subtype: 'success', request_id: message.request_id, response: {},
    }}) + '\\n')
  }
  if (message.type === 'user') {
    process.stdout.write('{"type":"system","subtype":"init","model":"synthetic"}\\n')
    ${beforeResult}
    process.stdin.destroy()
    const result = ${JSON.stringify(JSON.stringify(result))}
    ${emitResult}
  }
})
`
}

test('Claude accepts split UTF-8 and EOF after a final result without a newline', async (t) => {
  const cli = fake(t, 'claude', claudeReply())
  assert.deepEqual(await cli.provider.run(cli.call), {data: {text: 'Shell 🐚'}, model: 'synthetic', tokens: 5, costUsd: 0})
})

for (const flushMs of [75, 2500]) {
  test(`Claude waits for a clean exit ${flushMs} ms after a newline-terminated result`, async (t) => {
    const cli = fake(t, 'claude', claudeReply({emitResult: `
      process.stdout.write(result + '\\n')
      setTimeout(() => write('flushed', ''), ${flushMs})
    `}))
    assert.deepEqual(await cli.provider.run(cli.call), {data: {text: 'Shell 🐚'}, model: 'synthetic', tokens: 5, costUsd: 0})
    assert.ok(existsSync(join(cli.dir, 'flushed')))
  })
}

test('Claude reports nonzero exit and split stderr even after receiving a success result', async (t) => {
  const cli = fake(t, 'claude', claudeReply({beforeResult: 'process.exitCode = 9; split(process.stderr, "Crashed 🐚")'}))
  await assert.rejects(cli.provider.run(cli.call), /claude exited with 9: Crashed 🐚/)
})

test('Claude rejects a result whose usage is missing the input count', async (t) => {
  const cli = fake(t, 'claude', claudeReply({usage: {output_tokens: 2}}))
  await assert.rejects(cli.provider.run(cli.call), /claude reported invalid token usage/)
})

const tree = (stdio: 'ignore' | ['ignore', 'inherit', 'ignore']) => `
const {spawn} = require('node:child_process')
spawn(process.execPath, ['-e', \`
  const fs = require('node:fs')
  process.on('SIGTERM', () => fs.writeFileSync(process.argv[1] + '/worker-term', ''))
  fs.writeFileSync(process.argv[1] + '/worker.tmp', String(process.pid))
  fs.renameSync(process.argv[1] + '/worker.tmp', process.argv[1] + '/worker')
  setTimeout(() => process.exit(0), 15000)
\`, dir], {stdio: ${JSON.stringify(stdio)}})
process.on('SIGTERM', () => process.exit(0))
write('leader', process.pid)
write('home', process.env.HOME)
`

async function until(check: () => boolean, ms: number) {
  const deadline = Date.now() + ms
  while (!check() && Date.now() < deadline) await delay(25)
  assert.ok(check())
}

function running(pid: number) {
  const {stdout, error} = spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], {encoding: 'utf8'})
  assert.ifError(error)
  return /^[^Z\s]/.test(stdout.trim())
}

for (const name of ['claude', 'codex'] as const) {
  test(`${name} kills a TERM-resistant descendant after the leader exits on cancellation`, {timeout: 12_000}, async (t) => {
    const cli = fake(t, name, tree(name === 'codex' ? ['ignore', 'inherit', 'ignore'] : 'ignore'))
    const read = (file: string) => readFileSync(join(cli.dir, file), 'utf8')
    const exists = (file: string) => existsSync(join(cli.dir, file))
    const controller = new AbortController()
    const call = {...cli.call, signal: controller.signal}
    const reason = new Error('Synthetic cancellation')
    const b = budget(join(cli.dir, 'budget.json'), 5)
    let fallbackCalls = 0
    const fallback: Provider = {name: 'fallback', async run() { fallbackCalls++; throw new Error('Unexpected fallback') }}
    const rejected = assert.rejects(firstAnswer([cli.provider, fallback], b, call, (data) => data), (error) => error === reason)
    try {
      await until(() => exists('worker'), 3000)
      const worker = Number(read('worker'))
      controller.abort(reason)
      await rejected
      assert.equal(fallbackCalls, 0)
      await until(() => exists('worker-term'), 1000)
      await until(() => !running(worker), GRACE_MS + 2000)
      if (name === 'codex') await until(() => !existsSync(read('home')), 1000)
    } finally {
      for (const file of ['leader', 'worker']) {
        if (!exists(file)) continue
        const pid = Number(read(file))
        if (!running(pid)) continue
        try {
          process.kill(pid, 'SIGKILL')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        }
      }
    }
  })
}

test('Codex times out when a child closes both streams and keeps running', async (t) => {
  const cli = fake(t, 'codex', `
    process.stdout.end()
    process.stderr.end()
    write('running', process.pid)
    setTimeout(() => process.exit(0), 5000)
  `)
  await assert.rejects(cli.provider.run({...cli.call, timeoutMs: 1200}), /^Error: codex gave no answer in 1.2 s$/)
  assert.ok(existsSync(join(cli.dir, 'running')))
})

test('Codex reports a spawn failure with no timeout left behind', async (t) => {
  const cli = fake(t, 'codex', '', '/nonexistent/barkever-test-interpreter')
  const scheduled = t.mock.method(globalThis, 'setTimeout')
  const cleared = t.mock.method(globalThis, 'clearTimeout')
  await assert.rejects(cli.provider.run(cli.call), {code: 'ENOENT'})
  const deadline = scheduled.mock.calls.find(({arguments: [, ms]}) => ms === cli.call.timeoutMs)
  assert.ok(deadline)
  assert.ok(cleared.mock.calls.some(({arguments: [timer]}) => timer === deadline.result))
})

test('rejected output still counts and can exhaust the budget before fallback', async (t) => {
  const b = budget(join(temp(t), 'budget.json'), 5)
  const first = fake(t, 'codex', `fs.writeFileSync('answer.json', '{}'); process.stdout.end(${JSON.stringify(completion)})`)
  let fallback = 0
  const next: Provider = {name: 'next', async run(call) { fallback++; return first.provider.run(call) }}
  await assert.rejects(firstAnswer([first.provider, next], b, first.call, () => {throw new Error('Unusable result')}), new RegExp(SPENT))
  assert.equal(fallback, 0)
  assert.equal(b.left(), 0)
})

test('a budget write failure stops fallback', async (t) => {
  const first = fake(t, 'codex', `fs.writeFileSync('answer.json', '{}'); process.stdout.end(${JSON.stringify(completion)})`)
  const error = new Error('Cannot save token count')
  const b = {left: () => 5, spend: () => {throw error}}
  let fallback = 0
  const next: Provider = {name: 'next', async run(call) { fallback++; return first.provider.run(call) }}
  await assert.rejects(firstAnswer([first.provider, next], b, first.call, (data) => data), error)
  assert.equal(fallback, 0)
})

test('budget rejects invalid spends, ignores invalid stored counts and uses one day per spend', (t) => {
  const file = join(temp(t), 'budget.json')
  const today = new Date(2026, 8, 4, 23, 59)
  const tomorrow = new Date(2026, 8, 5, 0, 0)
  const b = budget(file, 10, () => today)
  for (const tokens of ['2', -2, null, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    writeFileSync(file, JSON.stringify({day: '2026-09-04', tokens}))
    assert.equal(b.left(), 10)
  }
  for (const tokens of [-1, NaN, Infinity, 1.5]) assert.throws(() => b.spend(tokens), /invalid token usage/)
  b.spend(2)
  let reads = 0
  budget(file, 10, () => reads++ === 0 ? today : tomorrow).spend(3)
  assert.equal(b.left(), 5)
  assert.equal(budget(file, 10, () => tomorrow).left(), 10)
})

test('a missing AI switch defaults on and corrupt state fails closed until explicitly enabled', (t) => {
  const file = join(temp(t), 'switch.json')
  const power = aiSwitch(file)
  assert.equal(power.on(), true)
  for (const corrupt of ['{', 'null', '{"on":"true"}']) {
    writeFileSync(file, corrupt)
    assert.equal(power.on(), false)
  }
  power.set(true)
  assert.equal(aiSwitch(file).on(), true)
})

test('the switch stays off if its backing file disappears while the app is running', (t) => {
  const dir = temp(t)
  const file = join(dir, 'switch.json')
  aiSwitch(file).set(false)
  const power = aiSwitch(file)
  rmSync(file)
  assert.equal(power.on(), false)
  power.set(true)
  assert.equal(power.on(), true)
})
