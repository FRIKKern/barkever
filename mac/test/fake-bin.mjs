import {chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cliDigest} from '../src/ai/test-cli.mjs'

const FAKES = fileURLToPath(new URL('./fake', import.meta.url))
const CLIS = ['claude', 'codex']
export const fakeCliDigests = () => JSON.stringify(Object.fromEntries(CLIS.map((name) => [name, cliDigest(join(FAKES, name))])))

export const PARENT_WATCH = join(FAKES, 'parent-watch.cjs')

export function installFakeBin(dir, behavior) {
  mkdirSync(dir, {recursive: true})
  for (const file of readdirSync(FAKES)) copyFileSync(join(FAKES, file), join(dir, file))
  for (const file of ['model-test-env.cjs', 'model-test-network.cjs'])
    copyFileSync(new URL(`../src/ai/${file}`, import.meta.url), join(dir, file))
  for (const cli of CLIS) chmodSync(join(dir, cli), 0o755)
  const behave = (next) => writeFileSync(join(dir, 'behavior.json'), JSON.stringify(next))
  behave(behavior)
  const read = (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim().split('\n') : [])
  const calls = () => read('calls.jsonl').map((line) => JSON.parse(line))
  const termed = () => Object.fromEntries(read('sigterm').map((line) => line.split(' ').map(Number)))
  const trapped = () => Object.fromEntries(read('trapped').map((line) => line.split(' ')).map(([cli, pid]) => [cli, Number(pid)]))
  return {behave, calls, termed, trapped}
}
