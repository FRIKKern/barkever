import {accessSync, constants, statSync} from 'node:fs'
import {join} from 'node:path'
import {accountHome} from '../account-home.ts'

export type Call = {system: string; prompt: string; schema: Record<string, unknown>; cwd: string; env: Record<string, string>; timeoutMs: number}
export type Reply = {data: unknown; model: string; tokens: number; costUsd: number | null}
export type Provider = {name: string; run(call: Call): Promise<Reply>}

const KEPT = ['USER', 'LOGNAME', 'LANG', 'TMPDIR', 'SHELL', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'] as const

export function childEnv(env: NodeJS.ProcessEnv, path: string): Record<string, string> {
  const home = accountHome(env.HOME)
  const out: Record<string, string> = {PATH: path}
  if (home) out.HOME = home
  for (const key of KEPT) if (env[key]) out[key] = env[key]
  return out
}

function runnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

export const findTool = (name: string, path: string | string[]) =>
  (typeof path === 'string' ? path.split(':') : path).map((dir) => join(dir, name)).find(runnable)
