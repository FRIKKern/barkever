const {readFileSync} = require('node:fs')
const {basename} = require('node:path')

const PROVIDERS = 'ANTHROPIC|OPEN[-_]?AI|CLAUDE|CODEX|GEMINI|GOOGLE|MISTRAL|GROQ|DEEPSEEK|OPENROUTER|XAI|COHERE|TOGETHER|FIREWORKS|PERPLEXITY'
const CREDENTIAL_NAME = new RegExp(`(?:^|[._-])(?:(?:API|ENV)[-_]?KEY|(?:API|AUTH|OAUTH|BEARER|ACCESS|REFRESH)[-_]?TOKEN|(?:${PROVIDERS})[-_]?(?:KEY|TOKEN|SECRET))(?:[._-]|$)|^(?:HF_TOKEN|HUGGING_FACE_HUB_TOKEN)$`, 'i')
const PROVIDER_ENV = /^(?:CLAUDECODE$|CLAUDE_CODE_|CLAUDE_(?!CONFIG_DIR$)|ANTHROPIC_|OPENAI_|CODEX_(?!HOME$)|AZURE_OPENAI_|GOOGLE_(?:APPLICATION_CREDENTIALS$|GENAI_)|VERTEX_|GEMINI_|AWS_(?:ACCESS_KEY_ID$|SECRET_ACCESS_KEY$|SESSION_TOKEN$|PROFILE$))/i
const PROXY_ENV = /^(?:(?:HTTPS?_PROXY|ALL_PROXY|NO_PROXY|NODE_USE_ENV_PROXY)$|GLOBAL_AGENT_)/i
const SDK_METADATA = new Set(['CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_AGENT_SDK_VERSION'])
const CREDENTIAL_FLAG = /^--(?:key|token|secret|authorization)$/i
const CREDENTIAL_HEADER = /^(?:--headers?=)?\s*(?:x-api-key|authorization)\s*:/i
const ASSIGNMENT = /(?:^|[={,])\s*["']?([\w.-]+)["']?\s*(?=[:=])/g
const ASSIGNED = /[:=]\s*["']?([\w.-]+)/g
const ENV_NAME = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)+$/
const KEY_LOGIN = /(?:^|[\s.{,"'-])(?:preferred[-_]?auth[-_]?method|forced?[-_]?login[-_]?method)["']?\s*[:=]\s*["']?(?:api(?:[-_]?key)?|console)["']?(?=$|[\s,}])/i
const TOKEN = /(?<![\w-])(?:sk-(?:(?:ant|proj|svcacct|or)-[\w-]{20,}|[a-z0-9]{32,})|AIza[\w-]{35}|(?:hf_|gsk_|xai-)[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|Bearer\s+[\w.~+/-]{16,})(?![\w-])/i
const AWS_ACCESS_KEY = /(?<![\w-])AKIA[0-9A-Z]{16}(?![\w-])/

const splitWords = (name) => name.replace(/([a-z\d])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$2_')
const credentialName = (name) => CREDENTIAL_NAME.test(name) || CREDENTIAL_NAME.test(splitWords(name))
const providerName = (name) => credentialName(name) || PROVIDER_ENV.test(name)
const namesKeyVariable = (value) => ENV_NAME.test(value) && credentialName(value)
const isProxyEnv = (name) => PROXY_ENV.test(name)
const hasToken = (value) => TOKEN.test(value) || AWS_ACCESS_KEY.test(value)
const tokenEntry = ([name, value]) => hasToken(name) || hasToken(value ?? '')
const guardPreload = (file) => `--require=${JSON.stringify(file)}`
const modelTestGuardOptions = guardPreload(require('node:path').join(__dirname, 'model-test-network.cjs'))
const scrubModelEnv = (env) => Object.fromEntries(Object.entries(env).filter((entry) =>
  !/^NODE_OPTIONS$/i.test(entry[0]) && !providerName(entry[0]) && !isProxyEnv(entry[0]) && !tokenEntry(entry)))

function credentialRefusal(args, env = process.env) {
  const keys = Object.keys(env).filter((key) => providerName(key) && !SDK_METADATA.has(key))
  const reported = keys.filter((key) => /^[a-z_][a-z_0-9]*$/i.test(key) && !hasToken(key))
  if (reported.length) return `the environment carries ${reported.join(', ')}`
  if (keys.length || Object.entries(env).some(tokenEntry)) return 'the environment carries a provider credential'
  const hasCredential = args.some((arg) => {
    const [name] = arg.split(/[=:]/, 1)
    return hasToken(arg) || (name.startsWith('--') && credentialName(name)) || CREDENTIAL_FLAG.test(name) || CREDENTIAL_HEADER.test(arg) ||
      KEY_LOGIN.test(arg) || namesKeyVariable(arg) ||
      Array.from(arg.matchAll(ASSIGNMENT), ([, field]) => field).some(credentialName) ||
      Array.from(arg.matchAll(ASSIGNED), ([, value]) => value).some(namesKeyVariable)
  })
  if (hasCredential) return 'the arguments carry an API key'
}

const MISSING = new Set(['ENOENT', 'ENOTDIR'])
const filled = (value) => (typeof value === 'string' ? value !== '' : typeof value === 'number' ||
  (Boolean(value) && typeof value === 'object' && Object.values(value).some(filled)))
const storedKey = (value) => Boolean(value) && typeof value === 'object' &&
  Object.entries(value).some(([name, inner]) => (credentialName(name) && filled(inner)) || storedKey(inner))

function storedCredentialRefusal(files) {
  for (const file of files) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if (MISSING.has(error?.code)) continue
      return `${basename(file)} could not be read`
    }
    let data
    try {
      data = JSON.parse(text)
    } catch {}
    if (hasToken(text) || storedKey(data)) return `${basename(file)} holds a model credential`
  }
}

module.exports = {credentialRefusal, guardPreload, isProxyEnv, modelTestGuardOptions, scrubModelEnv, storedCredentialRefusal}
