import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {linkSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:net'

export const HOST = '127.0.0.1'

export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer().once('error', fail)
    s.listen(0, HOST, () => {
      const {port} = s.address() as {port: number}
      s.close((error) => error ? fail(error) : done(port))
    })
  })
}

export function savedPort(file: string): number | undefined {
  let text: string
  try {
    text = readFileSync(file, 'utf8').trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  if (!/^\d+$/.test(text)) return undefined
  const port = Number(text)
  return port > 1024 && port < 65536 ? port : undefined
}

function discard(file: string) {
  try {
    unlinkSync(file)
  } catch {}
}

function repairPort(file: string, tmp: string): number {
  const pending = `${file}.repair`
  const replacement = `${tmp}.repair`
  try {
    linkSync(tmp, pending)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }

  try {
    try {
      linkSync(pending, replacement)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    let port = savedPort(file)
    if (port === undefined) {
      port = savedPort(replacement)
      assert(port !== undefined)
      renameSync(replacement, file)
    }
    discard(pending)
    return port
  } finally {
    discard(replacement)
  }
}

export async function installPort(file: string, choosePort = freePort): Promise<number> {
  const kept = savedPort(file)
  if (kept !== undefined) return kept
  const port = await choosePort()
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, `${port}\n`)
    try {
      linkSync(tmp, file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const installed = savedPort(file)
      return installed ?? repairPort(file, tmp)
    }
    return port
  } finally {
    discard(tmp)
  }
}
