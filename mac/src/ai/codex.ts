import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {validTokens} from './budget.ts'
import {checkExit, NotSignedIn, startCli, withDeadline, type CancellableCall} from './first-answer.ts'
import {CODEX_SIGN_IN} from './messages.mjs'
import type {Provider} from './provider.ts'

const OFF = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'multi_agent', 'hooks', 'view_image', 'skill_search', 'tool_suggest', 'goals', 'sleep_tool']

export {GRACE_MS} from './first-answer.ts'

type Event = {type: string; usage?: {input_tokens?: unknown; output_tokens?: unknown}; error?: {message?: unknown}}

const codexArgs = (system: string) => [
  'exec',
  '--json',
  '--output-schema',
  'schema.json',
  '--output-last-message',
  'answer.json',
  '--sandbox',
  'read-only',
  '--skip-git-repo-check',
  '--ephemeral',
  '--ignore-user-config',
  '--ignore-rules',
  '-c',
  'web_search="disabled"',
  '-c',
  'approval_policy="never"',
  '-c',
  'cli_auth_credentials_store="file"',
  '-c',
  `developer_instructions=${JSON.stringify(system)}`,
  ...OFF.flatMap((f) => ['--disable', f]),
  '-',
]

export const codex = (bin: string) => ({
  name: 'codex',
  run(call: CancellableCall) {
    const {system, prompt, schema, cwd, env} = call
    return withDeadline('codex', call, async ({signal}) => {
      const login = join(env.CODEX_HOME ?? join(env.HOME, '.codex'), 'auth.json')
      if (!existsSync(login)) throw new NotSignedIn(CODEX_SIGN_IN)
      writeFileSync(join(cwd, 'schema.json'), JSON.stringify(schema))
      const home = mkdtempSync(join(tmpdir(), 'barkever-codex-home-'))
      try {
        const codexHome = join(home, '.codex')
        mkdirSync(codexHome)
        symlinkSync(login, join(codexHome, 'auth.json'))
        const {child, closed} = startCli(bin, codexArgs(system), cwd, {...env, HOME: home, CODEX_HOME: codexHome}, signal)
        const lines = createInterface({input: child.stdout, crlfDelay: Infinity})
        let completed: Event | undefined
        let failed: Event | undefined
        let malformed = false
        lines.on('error', () => {malformed = true})
        lines.on('line', (line) => {
          if (!line.trim()) return
          try {
            const event = JSON.parse(line) as Event | null
            if (typeof event?.type !== 'string') malformed = true
            if (event?.type === 'turn.completed') completed = event
            if (event?.type === 'turn.failed') failed = event
          } catch {
            malformed = true
          }
        })
        child.stdin.end(prompt)
        const exit = await closed
        lines.close()
        signal.throwIfAborted()
        const detail = failed?.error?.message
        if (typeof detail === 'string' && detail.trim()) throw new Error(detail)
        checkExit('codex', exit)
        if (failed) throw new Error('codex reported a failed turn')
        if (malformed) throw new Error('codex emitted malformed JSON events')
        if (!completed) throw new Error('codex stopped before the turn completed')
        const {input_tokens: input, output_tokens: output} = completed.usage ?? {}
        if (!validTokens(input) || !validTokens(output) || !validTokens(input + output)) throw new Error('codex reported invalid token usage')
        try {
          const data: unknown = JSON.parse(readFileSync(join(cwd, 'answer.json'), 'utf8'))
          return {data, model: 'codex', tokens: input + output, costUsd: null}
        } catch (error) {
          if (error instanceof SyntaxError) throw new Error('codex answer file is malformed')
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('codex stopped without an answer file')
          throw error
        }
      } finally {
        rmSync(home, {recursive: true, force: true})
      }
    })
  },
} satisfies Provider)
