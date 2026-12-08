const {appendFileSync, existsSync, readdirSync, readFileSync} = require('node:fs')
const {basename, join} = require('node:path')

const HERE = __dirname
require('./parent-watch.cjs')
const CREDENTIAL = /API[-_]?KEY|(?:API|AUTH|OAUTH|BEARER)[-_]?TOKEN|^HF_TOKEN$|^HUGGING_FACE_HUB_TOKEN$/i
const FORBIDDEN_ENV = /^CLAUDECODE$|^CLAUDE_CODE_SSE_PORT$|^OPENAI_|^CODEX_(?!HOME$)/i
const CREDENTIAL_FLAG = /^--(?:key|token|authorization)$/i
const CREDENTIAL_HEADER = /^(?:--headers?=)?\s*(?:x-api-key|authorization)\s*:/i
const ASSIGNMENT = /(?:^|[={,])\s*["']?([\w.-]+)["']?\s*(?=[:=])/g

function credentialRefusal(cli, args) {
  const keys = Object.keys(process.env).filter((key) => CREDENTIAL.test(key) || FORBIDDEN_ENV.test(key))
  if (keys.length) return `fake ${cli}: refused, the environment carries ${keys.join(', ')}`
  const hasCredential = args.some((arg) => {
    const [name] = arg.split(/[=:]/, 1)
    return CREDENTIAL.test(name) || CREDENTIAL_FLAG.test(name) || CREDENTIAL_HEADER.test(arg) ||
      Array.from(arg.matchAll(ASSIGNMENT), ([, field]) => field).some((field) => CREDENTIAL.test(field))
  })
  if (hasCredential) return `fake ${cli}: refused, the arguments carry an API key`
}

function behavior(cli) {
  const file = join(HERE, 'behavior.json')
  return (existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))[cli]) || 'answer'
}

const open = (args, flag) => !` ${args.join(' ')} `.includes(` ${flag} `)
const dirHas = (dir) => existsSync(dir) && readdirSync(dir).length > 0

function doors(cli, args) {
  const home = process.env.HOME
  if (cli === 'claude') {
    const own = process.env.CLAUDE_CONFIG_DIR || join(home, '.claude')
    const settings = open(args, '--setting-sources=')
    return [
      ['settings.json', existsSync(join(own, 'settings.json')) && settings],
      ['CLAUDE.md', existsSync(join(own, 'CLAUDE.md')) && settings],
      ['rules', dirHas(join(own, 'rules')) && settings],
      ['skills', dirHas(join(own, 'skills')) && settings],
      ['agents', dirHas(join(own, 'agents')) && settings],
      ['~/.claude.json MCP', existsSync(join(home, '.claude.json')) && open(args, '--strict-mcp-config')],
    ]
  }
  const own = process.env.CODEX_HOME || join(home, '.codex')
  return [
    ['config.toml', existsSync(join(own, 'config.toml')) && open(args, '--ignore-user-config')],
    ['AGENTS.md', existsSync(join(own, 'AGENTS.md'))],
    ['AGENTS.override.md', existsSync(join(own, 'AGENTS.override.md'))],
    ['rules', dirHas(join(own, 'rules')) && open(args, '--ignore-rules')],
    ['hooks.json', existsSync(join(own, 'hooks.json')) && open(args, '--disable hooks')],
    ['skills', dirHas(join(own, 'skills'))],
    ['~/.agents/skills', dirHas(join(home, '.agents', 'skills'))],
    ['memories', dirHas(join(own, 'memories'))],
    ['agents', dirHas(join(own, 'agents'))],
  ]
}

const leaks = (cli, args) => doors(cli, args).filter(([, leak]) => leak).map(([name]) => name)

function record(cli, call) {
  appendFileSync(join(HERE, 'calls.jsonl'), JSON.stringify({cli, pid: process.pid, cwd: process.cwd(), env: Object.keys(process.env), home: process.env.HOME, codexHome: process.env.CODEX_HOME, ...call}) + '\n')
}

function refusal(cli, args, flags, own = []) {
  if (!basename(process.cwd()).startsWith('barkever-ai-') || readdirSync(process.cwd()).some((f) => !own.includes(f))) return `fake ${cli}: refused, not run in a fresh empty folder`
  const missing = flags.filter((f) => !f.ok)
  if (missing.length) return `fake ${cli}: refused, ${missing.map((f) => f.name).join(', ')}`
  const leaked = leaks(cli, args)
  if (leaked.length) return `fake ${cli}: refused, user config reached the model: ${leaked.join(', ')}`
  const login = cli === 'codex' ? join(process.env.CODEX_HOME, 'auth.json') :
    behavior(cli) === 'login' ? join(process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME, '.claude'), '.credentials.json') : undefined
  if (login && (!existsSync(login) || readFileSync(login, 'utf8') !== '{"auth_mode":"synthetic"}')) return `fake ${cli}: not signed in`
  if (behavior(cli) === 'fail') return `fake ${cli}: not signed in`
}

const hangs = (cli) => behavior(cli) === 'hang' && (process.on('SIGTERM', () => appendFileSync(join(HERE, 'sigterm'), `${process.pid} ${Date.now()}\n`)), appendFileSync(join(HERE, 'trapped'), `${cli} ${process.pid}\n`), setInterval(() => {}, 1000))

const WORD = /[\p{L}\p{N}]{4,}/gu

function answerFor(prompt) {
  const question = /^Question: (.*)$/m.exec(prompt)[1].toLowerCase()
  const notes = [...prompt.matchAll(/^\{.*\}$/gm)].map((m) => JSON.parse(m[0]))
  const words = question.match(WORD) || []
  const hits = notes
    .map((n) => ({n, quote: n.text.split(/(?<=[.!?])\s+|\n+/).find((s) => words.some((w) => s.toLowerCase().includes(w)))}))
    .filter((h) => h.quote)
    .slice(0, 3)
  if (!hits.length) return {found: false, answer: 'No note says this.', citations: []}
  return {found: true, answer: hits.map((h, i) => `${h.n.title} [${i + 1}]`).join(', ') + '.', citations: hits.map((h) => ({id: h.n.id, quote: h.quote}))}
}

const section = (prompt, tag) => (new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l))

function editFor(prompt, sign) {
  const [note] = section(prompt, 'notes')
  const signed = sign ? ` Author: ${sign}` : ''
  return {changes: section(prompt, 'selection').map((b) => ({block: b.id, after: `Tightened. ${b.text}${signed}`})), citations: [{id: note.id, quote: note.title}]}
}

function reply(cli, prompt) {
  const b = behavior(cli)
  if (typeof b === 'object' && 'reply' in b) return b.reply
  return prompt.startsWith('Edit: ') ? editFor(prompt, b.sign) : answerFor(prompt)
}

module.exports = {behavior, credentialRefusal, hangs, record, refusal, reply}
