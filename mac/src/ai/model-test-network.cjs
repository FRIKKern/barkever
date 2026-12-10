const {writeSync} = require('node:fs')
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

module.exports = {allowTestBarkpark}
