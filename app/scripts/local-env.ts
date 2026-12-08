import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {loadEnv} from 'vite'

const APP = fileURLToPath(new URL('..', import.meta.url))

export function loadServerEnv(mode: string, fromCli: boolean, env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(loadEnv(mode, APP, ['BARKPARK_', 'BARKEVER_SESSION_SECRET', 'BARKEVER_SHARED_TOKEN']))) env[key] ??= value
  if (fromCli) fillFromBarkparkCli(env)
}

function originOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const url = URL.parse(value)
  if (url && (url.protocol === 'http:' || url.protocol === 'https:') && url.href === `${url.origin}/`) return url.origin
}

export function fillFromBarkparkCli(env: NodeJS.ProcessEnv = process.env, path = `${homedir()}/.config/barkpark/config.json`): void {
  if (env.CI || env.VERCEL || (env.BARKPARK_URL && env.BARKPARK_TOKEN)) return
  let cfg: {server?: unknown; token?: unknown} | null
  try {
    cfg = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return
  }
  const origin = originOf(cfg?.server)
  if (!origin || (env.BARKPARK_URL && originOf(env.BARKPARK_URL) !== origin)) return
  env.BARKPARK_URL ||= origin
  if (typeof cfg?.token === 'string' && cfg.token.trim()) env.BARKPARK_TOKEN ||= cfg.token
}
