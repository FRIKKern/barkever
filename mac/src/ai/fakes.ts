import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {after} from 'node:test'
import {installFakeBin, PARENT_WATCH, type FakeBehavior} from '../../test/fake-bin.mjs'
import {allowUnitTestCli} from './test-cli.mjs'

const DOORS = [
  '.claude/settings.json',
  '.claude/CLAUDE.md',
  '.claude/rules/marker.md',
  '.claude/skills/marker/SKILL.md',
  '.claude/agents/marker.md',
  '.claude.json',
  '.codex/config.toml',
  '.codex/AGENTS.md',
  '.codex/AGENTS.override.md',
  '.codex/rules/default.rules',
  '.codex/hooks.json',
  '.codex/skills/marker/SKILL.md',
  '.agents/skills/marker/SKILL.md',
  '.codex/memories/memory_summary.md',
  '.codex/agents/marker.toml',
]

const UNIT = !!process.env.NODE_TEST_CONTEXT

export function testDir(prefix: string, gone: (dir: string) => void = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  if (UNIT)
    after(() => {
      gone(dir)
      rmSync(dir, {recursive: true, force: true, maxRetries: 5})
    })
  return dir
}

export function ownerHome() {
  const home = testDir('barkever-owner-home-')
  for (const door of DOORS) {
    mkdirSync(dirname(join(home, door)), {recursive: true})
    writeFileSync(join(home, door), `SYNTHETIC-MARKER ${door}`)
  }
  writeFileSync(join(home, '.codex', 'auth.json'), '{"auth_mode":"synthetic"}')
  return home
}

const kill = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
  }
}

const runningFrom = (dir: string) => spawnSync('ps', ['-Ao', 'pid=,command='], {encoding: 'utf8'}).stdout.split('\n').filter((l) => l.includes(dir)).map((l) => Number(l.trim().split(' ')[0]))

const reap = (dir: string) => runningFrom(dir).forEach(kill)

export const until = async (ok: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50))
  return ok()
}

export {PARENT_WATCH} from '../../test/fake-bin.mjs'

if (UNIT) createRequire(import.meta.url)(PARENT_WATCH)

export function fakeBin(behavior: FakeBehavior = {}, {dir = testDir('barkever-fake-bin-', reap), home = ownerHome()} = {}) {
  const installed = installFakeBin(dir, behavior)
  if (UNIT) for (const cli of ['claude', 'codex']) allowUnitTestCli(join(dir, cli))
  return {dir, home, ...installed}
}
