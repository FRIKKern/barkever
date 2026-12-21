import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {accountHome} from './account-home.ts'

const MARK = '__BARKEVER_PATH__'
const FRAME = `\0${MARK}\0`
const FINDER_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
const KNOWN = ['/opt/homebrew/bin', '/usr/local/bin']
const MAX_OUTPUT = 1024 * 1024

function framed(out: string): boolean {
  const frame = out.lastIndexOf(FRAME)
  return frame !== -1 && out.indexOf('\0', frame + FRAME.length) !== -1
}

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

export function knownPath(env: NodeJS.ProcessEnv = process.env) {
  const home = accountHome(env.HOME)
  const path = env.PATH?.split(':').some((dir) => dir.trim()) ? env.PATH : FINDER_PATH
  return mergePath(path, home && join(home, '.local', 'bin'), ...KNOWN)
}

export function loginShellPath(shell = process.env.SHELL || '/bin/zsh', timeout = 5000): Promise<string | undefined> {
  return new Promise((done) => {
    // Stdin is /dev/null, so a prompt in a startup file reads end of input instead of waiting forever.
    // The shell leads its own process group, so a stop reaches whatever its startup files started.
    const child = spawn(shell, ['-ilc', `printf '\\000%s\\000%s\\000' '${MARK}' "$PATH"`], {detached: true, stdio: ['ignore', 'pipe', 'ignore']})
    const chunks: Buffer[] = []
    let bytes = 0
    let settled = false
    const finish = (path?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // A writer that escaped the process group must not keep this pipe open.
      child.stdout.destroy()
      done(path)
    }
    // Interactive shells ignore SIGTERM, so only SIGKILL enforces the timeout.
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {}
      finish(undefined)
    }
    const timer = setTimeout(stop, timeout)
    // A job the startup files left running can hold the output open after the shell exits.
    // Once the shell has exited cleanly and its PATH frame is complete, read it without waiting on that job.
    let exited: number | null | undefined
    const settle = () => {
      if (exited !== 0) return
      const out = Buffer.concat(chunks).toString('utf8')
      // A complete frame settles even when it holds an empty PATH.
      if (framed(out)) finish(pathFromShell(out))
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      bytes += chunk.length
      if (bytes > MAX_OUTPUT) return stop()
      chunks.push(chunk)
      settle()
    })
    child.stdout.on('error', stop)
    child.once('error', () => finish(undefined))
    child.once('exit', (code) => {
      exited = code
      settle()
    })
    child.once('close', (code) => finish(code === 0 ? pathFromShell(Buffer.concat(chunks).toString('utf8')) : undefined))
  })
}
