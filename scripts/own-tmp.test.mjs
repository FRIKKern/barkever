import {strict as assert} from 'node:assert'
import {execFile, spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, test} from 'node:test'

const OWN = new URL('./own-tmp.mjs', import.meta.url).pathname
const MODEL_GUARD = new URL('../mac/src/ai/model-test-network.cjs', import.meta.url).pathname
const MAKE = `const {mkdtempSync, writeFileSync} = require('node:fs'); const {join} = require('node:path'); const d = mkdtempSync(join(require('node:os').tmpdir(), 'barkever-fake-bin-')); writeFileSync(join(d, 'calls.jsonl'), '{}'); console.log(process.pid + ' ' + d);`
const KID = `const kid = require('node:child_process').spawn('sleep', ['30.5'], {stdio: 'ignore'}); kid.unref(); console.log('kid ' + kid.pid);`
const HANG = 'setInterval(() => {}, 1000)'
const LIMIT = {timeout: 60_000}
const GROUP_GONE_MS = 3000
const temp = mkdtempSync(join(tmpdir(), 'barkever-own-tmp-test-'))
const clear = () => rmSync(temp, {recursive: true, force: true})
after(clear)

const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const kill = (pid) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {}
}
const living = new Set()
const cleanup = (t, kill) => {
  living.add(kill)
  t.after(() => {
    living.delete(kill)
    kill()
  })
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  process.on(signal, () => {
    for (const kill of living) kill()
    clear()
    process.exit(1)
  })
}

const gone = async (pid) => {
  for (let i = 0; i < 100 && alive(pid); i++) await wait(20)
  return !alive(pid)
}

function run(t, script, {signal, after, when = /\n/} = {}) {
  const own = spawn('node', [OWN, 'node', '-e', MAKE + script], {stdio: ['ignore', 'pipe', 'ignore']})
  let out = ''
  let sent
  const made = () => {
    const [pid, dir] = out.split('\n')[0].split(' ')
    return {pid: +pid || undefined, dir, kid: +(out.match(/^kid (\d+)$/m)?.[1] ?? 0) || undefined}
  }
  cleanup(t, () => {
    own.kill('SIGTERM')
    const {pid, kid} = made()
    for (const each of [-pid, pid, kid]) {
      try {
        process.kill(each, 'SIGKILL')
      } catch {}
    }
  })
  const send = () => {
    sent ??= Date.now()
    own.kill(signal)
  }
  if (after !== undefined) setTimeout(send, after)
  own.stdout.on('data', (d) => {
    out += d
    if (signal && after === undefined && when.test(out)) send()
  })
  return new Promise((done) => own.on('exit', (code) => done({code, took: Date.now() - sent, ...made()})))
}

const runs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('barkever-run-'))

test('a run that passes or fails keeps its exit code and leaves none of the dirs it made', LIMIT, async (t) => {
  const before = runs()
  for (const [script, want] of [['', 0], ['process.exit(3)', 3], ['throw new Error("planted")', 1]]) {
    const {code, pid, dir} = await run(t, script)
    assert.equal(code, want)
    assert.ok(dir.startsWith(tmpdir()) && dir !== tmpdir())
    assert.equal(existsSync(dir), false)
    assert.ok(await gone(pid))
  }
  assert.deepEqual(runs().filter((n) => !before.includes(n)), [])
})

test('a run stopped by a signal is stopped too, and still leaves nothing', LIMIT, async (t) => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
    const {code, pid, dir} = await run(t, HANG, {signal})
    assert.notEqual(code, 0, signal)
    assert.equal(existsSync(dir), false, signal)
    assert.ok(await gone(pid), signal)
  }
})

test('a child that handles termination and exits zero still reports cancellation', LIMIT, async (t) => {
  const script = `process.on('SIGTERM', () => process.exit(0)); console.log('ready'); ${HANG}`
  const {code, pid, dir} = await run(t, script, {signal: 'SIGTERM', when: /^ready$/m})
  assert.equal(code, 143)
  assert.equal(existsSync(dir), false)
  assert.ok(await gone(pid))
})

test('a signal at any moment of start-up leaves no dir and no process', LIMIT, async (t) => {
  const before = runs()
  for (const after of [0, 1, 2, 5, 10, 20, 40, 80, 160]) {
    const {pid, dir} = await run(t, HANG, {signal: 'SIGTERM', after})
    if (dir) assert.equal(existsSync(dir), false, `${after} ms`)
    if (pid) assert.ok(await gone(pid), `${after} ms`)
  }
  assert.deepEqual(runs().filter((n) => !before.includes(n)), [])
})

test('a child that ignores the signal is killed after a grace period', LIMIT, async (t) => {
  const {code, took, pid, dir} = await run(t, `process.on('SIGTERM', () => {}); console.log('trapped'); ${HANG}`, {signal: 'SIGTERM', when: /^trapped$/m})
  assert.notEqual(code, 0)
  assert.ok(took >= 1900 && took < 5000, `took ${took} ms from the signal`)
  assert.equal(existsSync(dir), false)
  assert.ok(await gone(pid))
})

test("the child's own children are stopped too, when it exits and when it is signalled", LIMIT, async (t) => {
  for (const [script, signal] of [['', undefined], [HANG, 'SIGTERM']]) {
    const {kid} = await run(t, KID + script, {signal, when: /^kid /m})
    assert.ok(kid)
    assert.ok(await gone(kid), signal ?? 'exit')
  }
})

test('a run whose parent is killed stops its child and removes its dir', LIMIT, async (t) => {
  const parent = spawn('node', ['-e', `require('node:child_process').spawn('node', [${JSON.stringify(OWN)}, 'node', '-e', ${JSON.stringify(MAKE + HANG)}], {stdio: 'inherit'}); ${HANG}`], {stdio: ['ignore', 'pipe', 'ignore']})
  let out = ''
  parent.stdout.on('data', (d) => (out += d))
  cleanup(t, () => {
    parent.kill('SIGKILL')
    const pid = +out.split(' ')[0]
    for (const each of [-pid, pid]) {
      try {
        process.kill(each, 'SIGKILL')
      } catch {}
    }
  })
  while (!out.includes('\n')) await wait(20)
  const [pid, dir] = out.trim().split(' ')
  parent.kill('SIGKILL')
  assert.ok(await gone(+pid))
  for (let i = 0; i < 100 && existsSync(dir); i++) await wait(20)
  assert.equal(existsSync(dir), false)
})

test("the child's own children get the signal first, so they can clean up", LIMIT, async (t) => {
  const marker = join(mkdtempSync(join(temp, 'case-')), 'termed')
  const kid = `process.on('SIGTERM', () => { require('node:fs').writeFileSync(process.argv[1], 'termed'); process.exit(0) }); console.log('kid-ready'); ${HANG}`
  const script = `const kid = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(kid)}, ${JSON.stringify(marker)}], {stdio: ['ignore', 'inherit', 'ignore']}); process.on('SIGTERM', () => {}); kid.on('exit', () => process.exit(0));`
  await run(t, script, {signal: 'SIGTERM', when: /^kid-ready$/m})
  assert.equal(readFileSync(marker, 'utf8'), 'termed')
})

test('a signal that lands right after the spawn, before own-tmp runs another line, still leaves no dir and no process', LIMIT, async (t) => {
  const plant = join(mkdtempSync(join(temp, 'case-')), 'slow-spawn.cjs')
  writeFileSync(plant, "const cp = require('node:child_process'); const spawn = cp.spawn; cp.spawn = (...a) => { const c = spawn(...a); require('node:fs').writeSync(1, 'spawned\\n'); const until = Date.now() + 500; while (Date.now() < until); return c }; require('node:module').syncBuiltinESMExports()")
  const token = `own-tmp-race-${process.pid}-${Date.now()}`
  cleanup(t, () => spawnSync('pkill', ['-9', '-f', token]))
  const before = runs()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
    const own = spawn('node', ['--require', plant, OWN, 'node', '-e', `/*${token}*/ ${HANG}`], {stdio: ['ignore', 'pipe', 'ignore']})
    cleanup(t, () => own.kill('SIGTERM'))
    own.stdout.on('data', (d) => String(d).includes('spawned') && own.kill(signal))
    await once(own, 'exit')
  }
  for (let i = 0; i < 100 && spawnSync('pgrep', ['-f', token]).status === 0; i++) await wait(20)
  assert.notEqual(spawnSync('pgrep', ['-f', token]).status, 0, 'a child outlived own-tmp')
  assert.deepEqual(runs().filter((n) => !before.includes(n)), [])
})

for (const args of [[], ['']]) {
  test(`no command (${JSON.stringify(args)}) is a usage error that makes no dir`, LIMIT, () => {
    const empty = mkdtempSync(join(temp, 'case-'))
    const {status, stderr} = spawnSync('node', [OWN, ...args], {env: {...process.env, TMPDIR: `${empty}/`}, encoding: 'utf8', timeout: 10_000})
    assert.equal(status, 2)
    assert.match(stderr, /^usage: /)
    assert.deepEqual(readdirSync(empty), [])
  })
}

for (const flag of ['--deadline=0', '--deadline=abc', '--deadline=', '--deadline', '--deadline=2147483648', '--deadline=5.5']) {
  test(`${flag} is a usage error that runs nothing and makes no dir`, LIMIT, () => {
    const empty = mkdtempSync(join(temp, 'case-'))
    const {status, stderr, stdout} = spawnSync('node', [OWN, flag, 'node', '-e', 'require("node:fs").writeSync(1, "ran")'], {env: {...process.env, TMPDIR: `${empty}/`}, encoding: 'utf8', timeout: 10_000})
    assert.equal(status, 2)
    assert.match(stderr, /^usage: /)
    assert.equal(stdout, '')
    assert.deepEqual(readdirSync(empty), [])
  })
}

test('a run past its deadline stops, exits 124 with one line and leaves no dir, also when a leftover child holds stdout', LIMIT, (t) => {
  const empty = mkdtempSync(join(temp, 'case-'))
  const holder = `sleep 29.${process.pid}`
  cleanup(t, () => spawnSync('pkill', ['-9', '-f', `^${holder}`]))
  const started = Date.now()
  const {status, stderr, stdout, error} = spawnSync('node', [OWN, '--deadline=1000', 'sh', '-c', `(${holder}; echo held) | cat`], {env: {...process.env, TMPDIR: `${empty}/`}, encoding: 'utf8', timeout: 20_000})
  assert.equal(error, undefined, 'stdout stayed held until the outer limit')
  assert.equal(status, 124)
  assert.equal(stderr, 'own-tmp: sh ran past its 1000 ms deadline; stopping it\n')
  assert.equal(stdout, '')
  assert.ok(Date.now() - started < 15_000)
  assert.notEqual(spawnSync('pgrep', ['-f', `^${holder}`]).status, 0)
  assert.deepEqual(readdirSync(empty), [])
})

test('a child that ignores the deadline signal is killed after the grace period, and still exits 124', LIMIT, () => {
  const empty = mkdtempSync(join(temp, 'case-'))
  const {status} = spawnSync('node', [OWN, '--deadline=500', 'node', '-e', `process.on('SIGTERM', () => {}); ${HANG}`], {env: {...process.env, TMPDIR: `${empty}/`}, encoding: 'utf8', timeout: 20_000})
  assert.equal(status, 124)
  assert.deepEqual(readdirSync(empty), [])
})

test('a run inside its deadline keeps its own exit code and output', LIMIT, () => {
  const {status, stdout} = spawnSync('node', [OWN, '--deadline=60000', 'node', '-e', 'console.log("done"); process.exit(3)'], {encoding: 'utf8', timeout: 30_000})
  assert.equal(status, 3)
  assert.equal(stdout, 'done\n')
})

test('a TMPDIR that does not exist fails before anything runs', LIMIT, () => {
  const {status, stdout} = spawnSync('node', [OWN, 'node', '-e', 'require("node:fs").writeSync(1, "ran")'], {env: {...process.env, TMPDIR: join(temp, 'no-such-dir/')}, encoding: 'utf8', timeout: 10_000})
  assert.equal(status, 1)
  assert.equal(stdout, '')
})

test('a command that does not exist exits 127 with one line, and leaves no dir', LIMIT, () => {
  const empty = mkdtempSync(join(temp, 'case-'))
  const {status, stderr} = spawnSync('node', [OWN, 'no-such-binary-xyz'], {env: {...process.env, TMPDIR: `${empty}/`}, encoding: 'utf8', timeout: 10_000})
  assert.equal(status, 127)
  assert.equal(stderr, 'own-tmp: no-such-binary-xyz: spawn no-such-binary-xyz ENOENT\n')
  assert.deepEqual(readdirSync(empty), [])
})

test('a runner killed with SIGKILL leaves nothing in its process group', LIMIT, async (t) => {
  const dir = mkdtempSync(join(temp, 'runner-'))
  const pids = join(dir, 'pids')
  const file = join(dir, 'hangs.test.mjs')
  writeFileSync(file, `
    import {spawn} from 'node:child_process'
    import {renameSync, writeFileSync} from 'node:fs'
    import {test} from 'node:test'
    test('hangs', () => {
      const kids = [spawn('sleep', ['30.7'], {stdio: 'ignore'}), spawn('node', ['-e', ${JSON.stringify(HANG)}], {stdio: 'ignore'})]
      const pids = ${JSON.stringify(pids)}
      writeFileSync(pids + '.writing', [process.ppid, process.pid, ...kids.map((k) => k.pid)].join(' '))
      renameSync(pids + '.writing', pids)
      return new Promise(() => {})
    })`)
  const {NODE_TEST_CONTEXT, ...outside} = process.env
  const own = spawn('node', [OWN, 'node', '--test', file], {stdio: 'ignore', env: outside})
  let runner
  cleanup(t, () => {
    own.kill('SIGKILL')
    if (runner) kill(-runner)
  })
  for (let i = 0; i < 1000 && !existsSync(pids); i++) await wait(20)
  const [leader, ...rest] = readFileSync(pids, 'utf8').split(' ').map(Number)
  runner = leader
  assert.equal(rest.length, 3)
  process.kill(runner, 'SIGKILL')
  for (const end = Date.now() + GROUP_GONE_MS; (alive(-runner) || rest.some(alive)) && Date.now() < end; ) await wait(20)
  assert.equal(alive(-runner), false, `the group of ${runner} still runs ${GROUP_GONE_MS} ms after its runner died`)
  assert.deepEqual(rest.filter(alive), [])
})

test('own-tmp removes provider credentials and configuration before spawning its command', () => {
  const token = ['sk', 'ant', 's'.repeat(35)].join('-')
  const supplied = {
    ANTHROPIC_API_KEY: 'synthetic-key',
    ANTHROPIC_BASE_URL: 'https://endpoint.invalid',
    OPENAI_API_KEY: 'synthetic-key',
    OPENAI_ORG_ID: 'synthetic-org',
    GEMINI_API_KEY: '',
    AWS_SESSION_TOKEN: 'synthetic-session',
    MISTRAL_KEY: 'synthetic-key',
    ACME_ACCESS_TOKEN: 'synthetic-token',
    anthropicApiKey: 'synthetic-key',
    INNOCENT_NAME: token,
    ...Object.fromEntries(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY',
      'GLOBAL_AGENT_HTTP_PROXY', 'GLOBAL_AGENT_HTTPS_PROXY', 'GLOBAL_AGENT_ENVIRONMENT_VARIABLE_NAMESPACE', 'GLOBAL_AGENT_FUTURE_SETTING']
      .flatMap((name) => [[name, 'synthetic-proxy-setting'], [name.toLowerCase(), '']])),
  }
  const kept = {BARKPARK_TOKEN: 'synthetic-barkpark-login', USER: 'fixture-user'}
  const input = Object.keys({...supplied, ...kept})
  const script = `console.log(JSON.stringify(Object.fromEntries(JSON.parse(process.argv[1]).map((key) => [key, process.env[key]]))))`
  const result = spawnSync('node', [OWN, 'node', '-e', script, JSON.stringify(input)], {
    env: {...process.env, NODE_OPTIONS: undefined, ...supplied, ...kept},
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim() === JSON.stringify(kept), true, 'child must see only the permitted fixture variables')
})

test('own-tmp names the dropped NODE_OPTIONS flags on one line', () => {
  const run = spawnSync(process.execPath, [OWN, 'node', '-e', 'console.log(process.env.NODE_OPTIONS)'], {
    env: {...process.env, NODE_OPTIONS: '--max-old-space-size=1024 --trace-warnings'},
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(run.error)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(run.stdout.trim(), 'undefined')
  assert.equal(run.stderr, 'own-tmp: dropped local NODE_OPTIONS (--max-old-space-size, --trace-warnings)\n')
})

test('a test that tries a provider connection fails before DNS even if it catches the refusal', () => {
  const file = join(temp, 'model-egress.test.cjs')
  writeFileSync(file, `
const {test} = require('node:test')
const https = require('node:https')
test('attempts model egress', () => {
  try {
    const req = https.get('https://api.openai.com/v1/models', {lookup(host, options, callback) {
      console.log('DNS reached')
      queueMicrotask(() => callback(new Error('fixture stops before DNS')))
    }})
    req.on('error', () => {})
  } catch {}
})
`)
  const run = spawnSync('node', [OWN, 'node', '--test', file], {
    env: {...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined},
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(run.error)
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stdout + run.stderr, /model test guard: refused a connection/)
  assert.doesNotMatch(run.stdout + run.stderr, /DNS reached/)
})

test('a positional socket with a string port still refuses model hosts before DNS', () => {
  const file = join(temp, 'model-socket.test.cjs')
  writeFileSync(file, `
const {test} = require('node:test')
const {Socket} = require('node:net')
const dns = require('node:dns')
test('attempts model egress', () => {
  dns.lookup = (host, options, callback) => {
    console.log('DNS reached')
    queueMicrotask(() => callback(new Error('fixture stops before DNS')))
  }
  const socket = new Socket()
  socket.on('error', () => {})
  socket.connect('443', new URL(process.env.BARKPARK_URL).hostname)
})
`)
  for (const host of ['api.anthropic.com', 'api.deepseek.com', 'api.together.ai', 'api.together.xyz',
    'api.fireworks.ai', 'api.cohere.com', 'api.cohere.ai', 'api.perplexity.ai']) {
    const run = spawnSync('node', [OWN, 'node', '--test', file], {
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        NODE_OPTIONS: undefined,
        BARKEVER_E2E: '1',
        BARKPARK_URL: `https://${host}`,
      },
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.ifError(run.error)
    assert.equal(run.status, 1, `${host}\n${run.stdout}${run.stderr}`)
    assert.match(run.stdout + run.stderr, /model test guard: refused a connection/)
    assert.doesNotMatch(run.stdout + run.stderr, /DNS reached/)
  }
})

test('a model fetch reaches neither DNS nor a loopback proxy', async (t) => {
  let received
  const proxy = createServer()
  proxy.on('connection', () => { received ??= 'TCP connection' })
  proxy.on('connect', (request, socket) => {
    received = `CONNECT ${request.url}`
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  proxy.listen(0, '127.0.0.1')
  t.after(() => proxy.close())
  await once(proxy, 'listening')

  const file = join(temp, 'model-proxy.test.cjs')
  writeFileSync(file, `
const dns = require('node:dns')
dns.lookup = (host, options, callback) => {
  console.log('DNS reached')
  queueMicrotask(() => callback(new Error('fixture stops before DNS')))
}
const signal = AbortSignal.timeout(2500)
if (process.env.MODEL_PROXY_CLIENT === 'https') {
  require('node:https').get('https://proxy-canary.invalid/v1/models', {signal}).on('error', () => {})
} else {
  fetch('https://api.anthropic.com/v1/models', {signal}).catch(() => {})
}
`)
  const env = {
    ...process.env,
    NODE_TEST_CONTEXT: undefined,
    NODE_OPTIONS: undefined,
  }
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`
  const native = {HTTPS_PROXY: proxyUrl, NODE_USE_ENV_PROXY: '1'}
  let resolveBootstrap = createRequire(new URL('../mac/package.json', import.meta.url))
  for (const dependency of ['electron-builder', 'app-builder-lib', '@electron/get'])
    resolveBootstrap = createRequire(resolveBootstrap.resolve(dependency))
  const bootstrap = resolveBootstrap.resolve('global-agent/bootstrap')
  const probes = [
    ['harness strips the native proxy before starting a test', [OWN, 'node', '--test', file], native, /refused a connection/],
    ['preload refuses residual native proxy configuration', ['--require', MODEL_GUARD, file], native, /refused proxy environment/],
    ['harness strips the global-agent proxy and bootstrap', [OWN, 'node', '--test', file], {
      GLOBAL_AGENT_HTTPS_PROXY: proxyUrl,
      NODE_OPTIONS: `-r ${JSON.stringify(bootstrap)}`,
      MODEL_PROXY_CLIENT: 'https',
    }, /refused a connection/],
    ['preload refuses residual global-agent configuration', ['--require', MODEL_GUARD, file], {
      global_agent_https_proxy: proxyUrl,
    }, /refused proxy environment/],
    ['preload refuses a previously installed global-agent', ['--require', bootstrap, '--require', MODEL_GUARD, file], {
      MODEL_PROXY_CLIENT: 'https',
    }, /refused a replacement http\.globalAgent/],
  ]
  for (const [name, args, settings, message] of probes) {
    await t.test(name, async () => {
      received = undefined
      const run = await new Promise((done) => execFile(process.execPath, args, {env: {...env, ...settings}, timeout: 5000},
        (error, stdout, stderr) => done({status: error?.code ?? 0, output: stdout + stderr})))
      assert.equal(received, undefined, `the fake proxy received ${received}`)
      assert.equal(run.status, 1, run.output)
      assert.match(run.output, message)
      assert.doesNotMatch(run.output, /DNS reached/)
    })
  }
})

test('the harness forwards only its guard preload and the guard rejects extra startup modules', () => {
  const marker = join(temp, 'preload-pids')
  const preload = join(temp, 'external preload.cjs')
  const file = join(temp, 'model-preload.test.cjs')
  writeFileSync(preload, `require('node:fs').appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n')`)
  writeFileSync(file, `
const fs = require('node:fs')
const pids = fs.readFileSync(${JSON.stringify(marker)}, 'utf8').trim().split('\\n')
require('node:assert/strict').deepEqual(pids, [process.env.FIXTURE_WRAPPER_PID])
`)
  const wrapper = join(temp, 'clean-preloads.mjs')
  writeFileSync(wrapper, `
process.env.FIXTURE_WRAPPER_PID = String(process.pid)
await import(${JSON.stringify(new URL('./own-tmp.mjs', import.meta.url).href)})
`)
  const outside = {...process.env, NODE_TEST_CONTEXT: undefined}
  for (const option of ['-r ', '--require=', '--import=', '--loader=']) {
    writeFileSync(marker, '')
    const setting = option + JSON.stringify(preload)
    const wrapped = spawnSync(process.execPath, [wrapper, 'node', '--test', file], {
      env: {...outside, NODE_OPTIONS: setting},
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.ifError(wrapped.error)
    assert.equal(wrapped.status, 0, wrapped.stdout + wrapped.stderr)
    writeFileSync(marker, '')
    const direct = spawnSync(process.execPath, ['-e', 'console.log("ran")'], {
      env: {...outside, NODE_OPTIONS: `--require=${JSON.stringify(MODEL_GUARD)} ${setting}`},
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.ifError(direct.error)
    assert.equal(direct.status, 1, direct.stderr)
    assert.match(direct.stderr, /model test guard: refused NODE_OPTIONS/)
    assert.equal(readFileSync(marker, 'utf8'), '')
  }
})

test('the guard refuses replacement HTTP agents and undici dispatchers', () => {
  const changes = [
    ['http.globalAgent', 'const http = require("node:http"); http.globalAgent = new http.Agent()'],
    ['https.globalAgent', 'const https = require("node:https"); https.globalAgent = new https.Agent()'],
    ...[1, 2].map((version) => ['undici global dispatcher',
      `globalThis[Symbol.for('undici.globalDispatcher.${version}')] = {dispatch() {}}`]),
  ]
  for (const [transport, change] of changes) {
    const run = spawnSync(process.execPath, ['--require', MODEL_GUARD, '-e', change], {
      env: {...process.env, NODE_OPTIONS: undefined},
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.ifError(run.error)
    assert.equal(run.status, 1, run.stderr)
    assert.ok(run.stderr.includes(`model test guard: refused a replacement ${transport}`), run.stderr)
    if (transport === 'undici global dispatcher')
      assert.match(run.stderr, /Restore the original dispatcher in afterEach or finally, or use a loopback test server/)
  }
  const preload = join(temp, 'replace-dispatcher.cjs')
  writeFileSync(preload, 'globalThis[Symbol.for("undici.globalDispatcher.1")] = {dispatch() {}}')
  const early = spawnSync(process.execPath, ['--require', preload, '--require', MODEL_GUARD, '-e', ''], {
    env: {...process.env, NODE_OPTIONS: undefined},
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(early.error)
  assert.equal(early.status, 1, early.stderr)
  assert.match(early.stderr, /model test guard: refused a preconfigured undici global dispatcher/)
})

test('a model connection in a worker fails the entire test process', () => {
  const attempt = `
const dns = require('node:dns')
dns.lookup = (host, options, callback) => {
  console.log('DNS reached')
  queueMicrotask(() => callback(new Error('fixture stops before DNS')))
}
require('node:net').connect(443, 'api.anthropic.com').on('error', () => {})
`
  const file = join(temp, 'model-worker.test.cjs')
  writeFileSync(file, `
const {Worker} = require('node:worker_threads')
const worker = new Worker(${JSON.stringify(attempt)}, {eval: true})
worker.on('exit', () => console.log('parent kept running'))
`)
  const run = spawnSync(process.execPath, [OWN, 'node', '--test', file], {
    env: {...process.env, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined},
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.ifError(run.error)
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stdout + run.stderr, /model test guard: refused a connection/)
  assert.doesNotMatch(run.stdout + run.stderr, /DNS reached|parent kept running/)
})
