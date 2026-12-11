const childProcess = require('node:child_process')
const {createHash} = require('node:crypto')
const {accessSync, constants: {X_OK}, readFileSync, realpathSync, statSync, writeSync} = require('node:fs')
const {syncBuiltinESMExports} = require('node:module')
const {basename, join, resolve} = require('node:path')
const {isIP, Socket} = require('node:net')
const {isMainThread} = require('node:worker_threads')
const {guardPreload, isProxyEnv} = require('./model-test-env.cjs')

function refuse(reason) {
  writeSync(2, `model test guard: ${reason}\n`)
  if (!isMainThread) process.kill(process.pid, 'SIGKILL')
  process.exit(1)
}

if (Object.keys(process.env).some(isProxyEnv)) refuse('refused proxy environment')
if (process.env.NODE_OPTIONS && process.env.NODE_OPTIONS !== guardPreload(__filename))
  refuse('refused NODE_OPTIONS outside the guard preload')

const agents = ['http', 'https'].map((protocol) => {
  const transport = require(`node:${protocol}`)
  const agent = transport.globalAgent
  if (Object.getPrototypeOf(agent ?? {}) !== transport.Agent.prototype || agent.options?.proxyEnv)
    refuse(`refused a replacement ${protocol}.globalAgent`)
  return {protocol, transport, agent}
})
const dispatcherSlots = ['undici.globalDispatcher.1', 'undici.globalDispatcher.2'].map((name) => Symbol.for(name))
const activeDispatchers = dispatcherSlots.map((slot) => globalThis[slot]).filter((value) => value !== undefined)
if (activeDispatchers.length) {
  const [agent] = activeDispatchers
  const factory = Object.getOwnPropertySymbols(agent ?? {}).find((key) => key.description === 'factory')
  const electronDefault = process.versions.electron && agent?.constructor?.name === 'Agent' &&
    agent[factory]?.name === 'defaultFactory' && !Object.hasOwn(agent, 'dispatch') &&
    activeDispatchers.every((value) => value === agent)
  if (!electronDefault) refuse('refused a preconfigured undici global dispatcher')
}
void globalThis.Response
const dispatchers = dispatcherSlots.map((slot) => globalThis[slot])

function checkTransports() {
  for (const {protocol, transport, agent} of agents)
    if (transport.globalAgent !== agent) refuse(`refused a replacement ${protocol}.globalAgent`)
  if (dispatcherSlots.some((slot, index) => globalThis[slot] !== dispatchers[index]))
    refuse('refused a replacement undici global dispatcher. Restore the original dispatcher in afterEach or finally, or use a loopback test server.')
}
process.on('beforeExit', checkTransports)

const connect = Socket.prototype.connect
const loopback = (host) => host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))
const provider = /(?:^|\.)(?:openai\.com|anthropic\.com|claude\.ai|chatgpt\.com|openrouter\.ai|groq\.com|x\.ai|mistral\.ai|googleapis\.com|huggingface\.co|amazonaws\.com|azure\.com|deepseek\.com|together\.(?:ai|xyz)|fireworks\.ai|cohere\.(?:ai|com)|perplexity\.ai)$/
const normalize = (host) => host.toLowerCase().replace(/^\[|\]$|\.$/g, '')

let barkpark
function allowTestBarkpark(origin) {
  const url = URL.parse(origin ?? '')
  const host = url && normalize(url.hostname)
  barkpark = host && !provider.test(host) ? host : undefined
}
if (process.env.BARKEVER_E2E === '1') allowTestBarkpark(process.env.BARKPARK_URL)

Socket.prototype.connect = function (...args) {
  checkTransports()
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  const opts = first && typeof first === 'object' ? first : undefined
  const host = normalize(opts?.host ?? (typeof second === 'string' ? second : 'localhost'))
  if (!loopback(host) && host !== barkpark) refuse('refused a connection outside loopback and the Barkpark test host')
  return Reflect.apply(connect, this, args)
}

const MODEL_CLIS = new Set(['claude', 'codex', 'gemini', 'aider', 'ollama', 'llm', 'openai', 'opencode', 'cursor-agent', 'qwen'])
const MODEL_PACKAGE = /node_modules\/(?:@anthropic-ai\/claude-(?:code|agent-sdk)|@openai\/codex|@google\/gemini-cli)/
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])
const RUNTIMES = new Set(['node', 'bun', 'deno', 'npx', 'pnpx', 'electron'])
const SHELL_COMMAND = /(?:^|[;&|(\n`]|\$\()\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:(?:exec|command|env(?:\s+[A-Za-z_]\w*=\S*)*)\s+)?([^\s;&|()<>`'"=]+)/g
const registered = (globalThis[Symbol.for('barkever.modelTestClis')] ??= new Map())
const cliDigest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const cliName = (file) => basename(file).toLowerCase().replace(/\.(?:c?js|mjs|exe)$/, '')

function fixtureDigests(name) {
  const digests = new Set()
  try {
    digests.add(cliDigest(join(__dirname, '..', '..', 'test', 'fake', name)))
  } catch {}
  try {
    const digest = JSON.parse(process.env.BARKEVER_TEST_AI_DIGESTS ?? '{}')[name]
    if (typeof digest === 'string') digests.add(digest)
  } catch {}
  return digests
}

function locate(command, path, cwd) {
  if (command.includes('/')) return resolve(cwd, command)
  for (const dir of (path ?? '').split(':')) {
    const file = resolve(cwd, dir || '.', command)
    try {
      if (!statSync(file).isFile()) continue
      accessSync(file, X_OK)
      return file
    } catch {}
  }
}

function checkCommand(command, args, env, cwd) {
  if (typeof command !== 'string' || !command) return
  const name = cliName(command)
  const scripts = command === process.execPath || RUNTIMES.has(name) ? args : []
  if ([command, ...scripts].some((word) => typeof word === 'string' && MODEL_PACKAGE.test(word)))
    refuse('refused to start a model CLI package under test')
  if (SHELLS.has(name)) {
    const flag = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/i.test(arg))
    if (flag >= 0) checkShell(args[flag + 1], env, cwd)
  }
  if (name === 'env') {
    const next = args.findIndex((arg) => typeof arg === 'string' && !arg.startsWith('-') && !arg.includes('='))
    if (next >= 0) checkCommand(args[next], args.slice(next + 1), env, cwd)
  }
  const file = locate(command, env?.PATH ?? process.env.PATH, cwd)
  if (!file) return
  let real = file
  try {
    real = realpathSync(file)
  } catch {}
  const model = [name, cliName(real)].find((candidate) => MODEL_CLIS.has(candidate))
  if (!model) return
  let digest
  try {
    digest = cliDigest(real)
  } catch {}
  if (digest && (registered.get(real) === digest || fixtureDigests(model).has(digest))) return
  refuse(`refused to start ${model} from ${file}; tests may run only the registered fake CLIs`)
}

function checkShell(script, env, cwd) {
  if (typeof script !== 'string') return
  if (MODEL_PACKAGE.test(script)) refuse('refused to start a model CLI package under test')
  for (const [, word] of script.matchAll(SHELL_COMMAND)) checkCommand(word, [], env, cwd)
}

const pairsEnv = (pairs) => Array.isArray(pairs) ?
  Object.fromEntries(pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)])) : undefined
const dirOf = (cwd) => (typeof cwd === 'string' ? cwd : cwd instanceof URL ? cwd.pathname : process.cwd())

const startChild = childProcess.ChildProcess.prototype.spawn
childProcess.ChildProcess.prototype.spawn = function (options) {
  if (options && typeof options === 'object')
    checkCommand(options.file, (options.args ?? []).slice(1), pairsEnv(options.envPairs), dirOf(options.cwd))
  return Reflect.apply(startChild, this, arguments)
}
for (const name of ['spawnSync', 'execFileSync']) {
  const run = childProcess[name]
  childProcess[name] = function (file, args, options) {
    const [list, opts] = Array.isArray(args) ? [args, options] : [[], args]
    if (opts?.shell) checkShell([file, ...list].join(' '), opts.env, dirOf(opts.cwd))
    else checkCommand(file, list, opts?.env, dirOf(opts?.cwd))
    return Reflect.apply(run, this, arguments)
  }
}
const execSync = childProcess.execSync
childProcess.execSync = function (command, options) {
  checkShell(command, options?.env, dirOf(options?.cwd))
  return Reflect.apply(execSync, this, arguments)
}
syncBuiltinESMExports()

module.exports = {allowTestBarkpark}
