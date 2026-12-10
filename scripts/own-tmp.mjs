import {spawn} from 'node:child_process'
import {appendFileSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {constants, tmpdir} from 'node:os'
import {join} from 'node:path'
import {modelTestGuardOptions, scrubModelEnv} from '../mac/src/ai/model-test-env.cjs'
import {REPORTER, reportDir} from './test-report.mjs'

const GRACE_MS = 2000
const DEADLINE_EXIT = 124

let child
let stopping
const group = (signal) => {
  try {
    process.kill(-child.pid, signal)
  } catch {}
}
const stop = (signal, code = 128 + constants.signals[signal]) => {
  if (stopping !== undefined) return
  stopping = code
  group(signal)
  setTimeout(() => group('SIGKILL'), GRACE_MS).unref()
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) process.on(signal, () => stop(signal))
const parent = process.ppid
setInterval(() => process.ppid !== parent && stop('SIGHUP'), 500).unref()

const asked = process.argv[2]?.startsWith('--deadline') ? process.argv[2] : undefined
const deadline = asked && +asked.match(/^--deadline=([1-9]\d*)$/)?.[1]
const [cmd, ...args] = process.argv.slice(asked ? 3 : 2)
if (!cmd || (asked && !(deadline <= 2147483647))) {
  console.error('usage: node scripts/own-tmp.mjs [--deadline=<1 to 2147483647 ms>] <command> [args...]')
  process.exit(2)
}
const env = scrubModelEnv(process.env)
const dropped = process.env.NODE_OPTIONS?.trim()
if (dropped && dropped !== modelTestGuardOptions) {
  const flags = Array.from(dropped.matchAll(/"(?:[^"\\]|\\.)*"|(?:^|\s)(--?[a-z][\w-]*)(?=[=\s]|$)/gi), ([, flag]) => flag)
    .filter((flag) => flag && process.allowedNodeEnvironmentFlags.has(flag))
  console.error(`own-tmp: dropped local NODE_OPTIONS${flags.length ? ` (${flags.join(', ')})` : ''}`)
}
if ((cmd === 'node' && args.includes('--test')) || cmd === 'playwright') env.NODE_OPTIONS = modelTestGuardOptions
const dir = reportDir()
const reports = Boolean(dir) && cmd === 'node' && args.includes('--test') && !process.env.BARKEVER_TEST_REPORTING
const run = reports
  ? ['--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${REPORTER}`, `--test-reporter-destination=${join(dir, `${process.pid}.jsonl`)}`, ...args]
  : args
if (reports) {
  mkdirSync(dir, {recursive: true})
  appendFileSync(join(dir, `${process.pid}.run.jsonl`), `${JSON.stringify({kind: 'run', argv: [cmd, ...run], nodeOptions: env.NODE_OPTIONS ?? '', cwd: process.cwd()})}\n`)
}
const root = mkdtempSync(join(tmpdir(), 'barkever-run-'))
child = spawn(cmd, run, {stdio: 'inherit', detached: true, env: {...env, TMPDIR: `${root}/`, ...(reports ? {BARKEVER_TEST_REPORTING: '1'} : {})}})
const done = (code) => {
  group('SIGKILL')
  rmSync(root, {recursive: true, force: true, maxRetries: 5})
  process.exit(code)
}
child.on('error', (error) => {
  console.error(`own-tmp: ${cmd}: ${error.message}`)
  done(127)
})
if (deadline)
  setTimeout(() => {
    if (stopping !== undefined) return
    console.error(`own-tmp: ${cmd} ran past its ${deadline} ms deadline; stopping it`)
    stop('SIGTERM', DEADLINE_EXIT)
  }, deadline)
child.on('exit', (code) => done(stopping ?? code ?? 1))
