import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {accountHome} from './account-home.ts'

const MARK = '__BARKEVER_PATH__'
const FRAME = `\0${MARK}\0`
const KNOWN = ['/opt/homebrew/bin', '/usr/local/bin']

export function pathFromShell(out: string): string | undefined {
  const frame = out.lastIndexOf(FRAME)
  if (frame !== -1) {
    const start = frame + FRAME.length
    const end = out.indexOf('\0', start)
    return end > start ? out.slice(start, end) : undefined
  }
  const lines = out.split(/\r?\n/)
  const mark = lines.lastIndexOf(MARK)
  return mark === -1 ? undefined : lines[mark + 1] || undefined
}

export function mergePath(...paths: (string | undefined)[]): string {
  return [...new Set(paths.flatMap((p) => p?.split(':') ?? []).filter(Boolean))].join(':')
}

export function knownPath() {
  const home = accountHome(process.env.HOME)
  return mergePath(process.env.PATH, home && join(home, '.local', 'bin'), ...KNOWN)
}

export function loginShellPath(shell = process.env.SHELL || '/bin/zsh', timeout = 5000): Promise<string | undefined> {
  return new Promise((done) =>
    execFile(shell, ['-ilc', `printf '\\000%s\\000%s\\000' '${MARK}' "$PATH"`], {timeout, encoding: 'utf8'}, (err, out) => done(err ? undefined : pathFromShell(out))),
  )
}
