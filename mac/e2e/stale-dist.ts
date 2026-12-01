import {readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'

const HINT = 'run pnpm e2e (builds first)'
const BUILD_INPUTS = ['vite.config.ts', '../design/tokens.json', '../contracts/barkpark/note.json']

export function staleDist(app: string): string | null {
  const built = statSync(join(app, 'dist/server/server.js'), {throwIfNoEntry: false})?.mtimeMs
  if (built === undefined) return `app/dist is missing: ${HINT}`
  const sources = readdirSync(join(app, 'src'), {recursive: true, withFileTypes: true}).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
  const newer = [...sources, ...BUILD_INPUTS.map((file) => join(app, file))].find((file) => (statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0) > built)
  return newer ? `app/dist is older than ${newer}: ${HINT}` : null
}
