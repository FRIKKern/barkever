import {readFileSync, writeFileSync} from 'node:fs'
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

export async function installPort(file: string, choosePort = freePort): Promise<number> {
  const kept = savedPort(file)
  if (kept !== undefined) return kept
  const port = await choosePort()
  const installed = savedPort(file)
  if (installed !== undefined) return installed
  writeFileSync(file, `${port}\n`)
  return port
}
