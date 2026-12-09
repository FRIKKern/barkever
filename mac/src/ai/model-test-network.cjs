const {writeSync} = require('node:fs')
const {isIP, Socket} = require('node:net')

const connect = Socket.prototype.connect
const loopback = (host) => host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'))
const provider = /(?:^|\.)(?:openai\.com|anthropic\.com|claude\.ai|chatgpt\.com|openrouter\.ai|groq\.com|x\.ai|mistral\.ai|googleapis\.com|huggingface\.co|amazonaws\.com|azure\.com)$/
const normalize = (host) => host.toLowerCase().replace(/^\[|\]$|\.$/g, '')

let barkpark
function allowTestBarkpark(origin) {
  const url = URL.parse(origin ?? '')
  const host = url && normalize(url.hostname)
  barkpark = host && !provider.test(host) ? host : undefined
}
if (process.env.BARKEVER_E2E === '1') allowTestBarkpark(process.env.BARKPARK_URL)

Socket.prototype.connect = function (...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  const opts = first && typeof first === 'object' ? first : undefined
  const host = normalize(opts?.host ?? (typeof first === 'number' && typeof second === 'string' ? second : 'localhost'))
  if (!loopback(host) && host !== barkpark) {
    writeSync(2, 'model test guard: refused a connection outside loopback and the Barkpark test host\n')
    process.exit(1)
  }
  return Reflect.apply(connect, this, args)
}

module.exports = {allowTestBarkpark}
