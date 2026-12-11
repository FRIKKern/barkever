import {spawn} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {validTokens, type Budget} from './budget.ts'
import {NONE} from './messages.mjs'
import type {Call, Provider, Reply} from './provider.ts'
import {verifiedCli} from './test-cli.mjs'

type Answered<T> = Omit<Reply, 'data'> & {data: T; provider: string}

export const SPENT = 'Today’s AI budget is used up. It starts again tomorrow.'
export {CLAUDE_SIGN_IN, CODEX_SIGN_IN, NONE} from './messages.mjs'
export const GRACE_MS = 2000

export class NotSignedIn extends Error {}

export type CancellableCall = Call & {signal?: AbortSignal}

export async function withDeadline<T>(name: string, {timeoutMs, signal}: CancellableCall, run: (abort: AbortController) => Promise<T>): Promise<T> {
  signal?.throwIfAborted()
  const abort = new AbortController()
  const cancel = () => abort.abort(signal?.reason)
  signal?.addEventListener('abort', cancel, {once: true})
  const stopped = new Promise<never>((_, reject) => {
    abort.signal.addEventListener('abort', () => reject(abort.signal.reason), {once: true})
  })
  const timer = setTimeout(() => abort.abort(new Error(`${name} gave no answer in ${timeoutMs / 1000} s`)), timeoutMs)
  try {
    return await Promise.race([stopped, Promise.resolve().then(() => run(abort))])
  } catch (error) {
    abort.abort(error)
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

type CliExit = {code: number | null; signal: NodeJS.Signals | null; stderr: string; spawnError?: Error; streamError?: Error}

export function startCli(bin: string, args: string[], cwd: string | undefined, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  signal.throwIfAborted()
  const child = spawn(verifiedCli(bin), args, {cwd, env, detached: true})
  let hardKill: NodeJS.Timeout | undefined
  let stderr = ''
  let spawnError: Error | undefined
  let streamError: Error | undefined
  const remember = (failure: Error) => {streamError ??= failure}
  const group = (sig: NodeJS.Signals | 0) => {
    if (child.pid === undefined) return false
    try {
      return process.kill(-child.pid, sig)
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== 'ESRCH') remember(failure as Error)
      return false
    }
  }
  const closePipes = () => {
    child.stdin.destroy()
    child.stdout.destroy()
    child.stderr.destroy()
  }
  const stop = () => {
    if (hardKill) return
    if (!group('SIGTERM')) {
      if (signal.aborted) closePipes()
      return
    }
    hardKill = setTimeout(() => {
      group('SIGKILL')
      closePipes()
    }, GRACE_MS)
  }
  signal.addEventListener('abort', stop, {once: true})
  child.once('exit', stop)
  child.once('error', (error) => {spawnError = error})
  child.stdin.on('error', (failure: NodeJS.ErrnoException) => {
    if (failure.code !== 'EPIPE' && failure.code !== 'ECONNRESET') remember(failure)
  })
  child.stdout.setEncoding('utf8').on('error', remember)
  child.stderr.setEncoding('utf8').on('error', remember).on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000)
  })
  const closed = new Promise<CliExit>((resolve) => child.once('close', (code, sig) => {
    signal.removeEventListener('abort', stop)
    if (hardKill && !group(0)) clearTimeout(hardKill)
    resolve({code, signal: sig, stderr: stderr.trim(), spawnError, streamError})
  }))
  return {child, closed}
}

export function checkExit(name: string, {code, signal, stderr, spawnError, streamError}: CliExit) {
  if (spawnError) throw spawnError
  if (signal || (code !== null && code !== 0)) {
    const status = signal ? `signal ${signal}` : code
    throw new Error(`${name} exited with ${status}${stderr ? `: ${stderr}` : ''}`)
  }
  if (streamError) throw streamError
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function firstAnswer<T>(providers: Provider[], budget: Budget, call: Omit<CancellableCall, 'cwd'>, accept: (data: unknown) => T): Promise<Answered<T>> {
  call.signal?.throwIfAborted()
  if (!providers.length) throw new Error(NONE)
  const failed: string[] = []
  for (const p of providers) {
    if (budget.left() <= 0) throw new Error(SPENT)
    const cwd = mkdtempSync(join(tmpdir(), 'barkever-ai-'))
    try {
      let reply: Reply
      try {
        reply = await p.run({...call, cwd})
        if (!validTokens(reply.tokens)) throw new Error('invalid token usage')
      } catch (e) {
        call.signal?.throwIfAborted()
        failed.push(e instanceof NotSignedIn ? e.message : `${p.name}: ${reason(e)}`)
        continue
      }
      budget.spend(reply.tokens)
      call.signal?.throwIfAborted()
      try {
        return {...reply, data: accept(reply.data), provider: p.name}
      } catch (e) {
        failed.push(`${p.name}: ${reason(e)}`)
      }
    } finally {
      rmSync(cwd, {recursive: true, force: true, maxRetries: 5, retryDelay: 50})
    }
  }
  throw new Error(failed.join(' · '))
}
