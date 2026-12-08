import {mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

export const DAILY_TOKENS = 400_000

export type Budget = {left(): number; spend(tokens: number): void}

const localDay = (d: Date) => d.toLocaleDateString('sv')

export const validTokens = (tokens: unknown): tokens is number =>
  typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0

export function writeAiState(file: string, state: object) {
  const dir = mkdtempSync(`${file}.tmp-`)
  try {
    const pending = join(dir, 'state.json')
    writeFileSync(pending, JSON.stringify(state), {mode: 0o600})
    renameSync(pending, file)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

export function budget(file: string, limit: number, now = () => new Date()): Budget {
  const used = (day: string) => {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as {day: string; tokens: unknown} | null
      return saved?.day === day && validTokens(saved.tokens) ? saved.tokens : 0
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return 0
      throw error
    }
  }
  return {
    left: () => Math.max(0, limit - used(localDay(now()))),
    spend(tokens) {
      if (!validTokens(tokens)) throw new Error('invalid token usage')
      const day = localDay(now())
      writeAiState(file, {day, tokens: Math.min(Number.MAX_SAFE_INTEGER, used(day) + tokens)})
    },
  }
}
