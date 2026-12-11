import {strict as assert} from 'node:assert'
import {spawnSync} from 'node:child_process'
import {existsSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {fakeBin, testDir} from './ai/fakes.ts'
import {modelTestGuardOptions} from './ai/model-test-env.cjs'

const GUARD = fileURLToPath(new URL('./ai/model-test-network.cjs', import.meta.url))
const SYSTEM_PATH = `${dirname(process.execPath)}:/usr/bin:/bin`

function realClis() {
  const dir = testDir('barkever-real-cli-')
  const marker = join(dir, 'ran')
  for (const name of ['claude', 'codex', 'gemini'])
    writeFileSync(join(dir, name), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, {mode: 0o755})
  return {dir, marker}
}

function bundledClaude() {
  const sdk = import.meta.resolve('@anthropic-ai/claude-agent-sdk')
  try {
    return createRequire(sdk).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`)
  } catch {
    return undefined
  }
}

const underGuard = (body: string, path: string, home: string, extra: Record<string, string> = {}) => spawnSync(
  process.execPath,
  ['--require', GUARD, '--input-type=module', '-e', `import cp, {spawnSync} from 'node:child_process'\n${body}\nconsole.log('the guard let it run')`],
  {encoding: 'utf8', env: {HOME: home, PATH: path, ...extra}, timeout: 30_000},
)

const finished = (start: string) => `await new Promise((done) => { const child = ${start}; child.on('error', done); child.on('close', done) })`

const STARTS: Record<string, string> = {
  'spawn': finished(`cp.spawn('claude', ['--version'])`),
  'spawn with a shell': finished(`cp.spawn('claude --version', {shell: true})`),
  'exec': `await new Promise((done) => cp.exec('FOO=1 claude --version', done))`,
  'execFile': `await new Promise((done) => cp.execFile('codex', ['exec'], done))`,
  'spawnSync': `cp.spawnSync('codex', ['exec'])`,
  'named spawnSync import': `spawnSync('claude', ['--version'])`,
  'execFileSync': `cp.execFileSync('claude', ['--version'])`,
  'execSync': `cp.execSync('true && codex exec')`,
  'env launcher': `cp.spawnSync('env', ['X=1', 'claude', '--version'])`,
  'sh -c': `cp.spawnSync('sh', ['-c', 'cd . && claude --version'])`,
  'a model CLI with no fake': `cp.spawnSync('gemini', [])`,
  'a model CLI package': `cp.spawnSync(process.execPath, [['node_modules', '@anthropic-ai', 'claude-code', 'cli.js'].join('/')])`,
  'fork of a model CLI package': finished(`cp.fork(['node_modules', '@openai', 'codex', 'bin', 'codex.js'].join('/'), {silent: true})`),
}

test('this test run carries the model test guard preload', () => {
  assert.equal(process.env.NODE_OPTIONS, modelTestGuardOptions)
  assert.ok(Reflect.get(globalThis, Symbol.for('barkever.modelTestClis')) instanceof Map)
})

test('a real model CLI found on PATH before the fakes ends the run before it starts', () => {
  const fake = fakeBin()
  const real = realClis()
  for (const [label, body] of Object.entries(STARTS)) {
    const run = underGuard(body, `${real.dir}:${fake.dir}:${SYSTEM_PATH}`, fake.home)
    assert.ifError(run.error)
    assert.equal(run.status, 1, `${label}: ${run.stdout}${run.stderr}`)
    assert.match(run.stderr, /model test guard: refused to start (?:claude|codex|gemini) from .*; tests may run only the registered fake CLIs|model test guard: refused to start a model CLI package under test/, label)
    assert.ok(!run.stdout.includes('the guard let it run'), label)
    assert.equal(existsSync(real.marker), false, label)
  }
  assert.deepEqual(fake.calls(), [])
})

test('the model CLI bundled with the Agent SDK is refused under test', () => {
  const bundled = bundledClaude()
  const run = bundled ?
    underGuard(`cp.spawnSync(process.env.BUNDLED_CLAUDE, ['--version'])`, SYSTEM_PATH, testDir('barkever-home-'), {BUNDLED_CLAUDE: bundled}) :
    underGuard(`cp.spawnSync('claude', [])`, `${realClis().dir}:${SYSTEM_PATH}`, testDir('barkever-home-'))
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stderr, /model test guard: refused to start/)
  assert.ok(!run.stdout.includes('the guard let it run'))
})

test('the registered fake CLIs found first run normally under the guard', () => {
  const fake = fakeBin()
  const real = realClis()
  const run = underGuard(`
    const run = spawnSync('claude', ['--version'], {input: ''})
    if (run.status !== 0) throw new Error(run.stderr.toString())
  `, `${fake.dir}:${real.dir}:${SYSTEM_PATH}`, fake.home)
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /the guard let it run/)
  assert.equal(existsSync(real.marker), false)
})

test('a fake CLI edited after it was copied is refused like a real one', () => {
  const fake = fakeBin()
  writeFileSync(join(fake.dir, 'claude'), '#!/bin/sh\nexit 0\n', {mode: 0o755})
  const run = underGuard(`cp.spawnSync('claude', [])`, `${fake.dir}:${SYSTEM_PATH}`, fake.home)
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stderr, /model test guard: refused to start claude from /)
})
