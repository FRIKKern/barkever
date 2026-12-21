import {execFile} from 'node:child_process'
import {createHash, hash, randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {constants} from 'node:fs'
import {open, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {dirname, join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {promisify} from 'node:util'
import {UpdateError, type UpdateInstaller} from './updater.ts'

type Transfer = {delivery?: Promise<boolean>}
type StageEvent = 'update-downloaded' | 'update-not-available'
type NativeUpdater = Pick<Electron.AutoUpdater, 'setFeedURL' | 'checkForUpdates' | 'quitAndInstall'> & {
  on(event: 'error', listener: () => void): void
  once(event: StageEvent, listener: () => void): void
  removeListener(event: StageEvent, listener: () => void): void
}
const run = promisify(execFile)
const tools = {timeout: 10_000, maxBuffer: 4 * 1024 * 1024}
const bundlePlist = 'Barkever.app/Contents/Info.plist'

export async function hasDeveloperSignature(executable: string) {
  const bundle = join(executable, '../../..')
  const developerId = 'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
  return run('/usr/bin/codesign', ['--verify', '--strict', '-R', developerId, bundle], tools).then(() => true, () => false)
}

async function verifyArchive(archive: string, version: string) {
  const {stdout} = await run('/usr/bin/unzip', ['-Z1', archive], tools)
  const entries = stdout.trimEnd().split('\n')
  const roots = ['Barkever.app/', '__MACOSX/']
  const plists = entries.filter((entry) => entry.toLowerCase() === bundlePlist.toLowerCase())
  if (plists.length !== 1 || plists[0] !== bundlePlist || entries.some((entry) =>
    !roots.some((root) => entry.startsWith(root)) || /\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(entry))) throw new Error('Invalid update archive layout')
  const {stdout: plist} = await run('/usr/bin/unzip', ['-p', archive, bundlePlist], {...tools, encoding: 'buffer'})
  const file = join(dirname(archive), 'Info.plist')
  await writeFile(file, plist, {flag: 'wx', mode: 0o600})
  const {stdout: found} = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-expect', 'string', '-n', '-o', '-', file], tools)
  if (found !== version) throw new Error('Update archive version does not match its manifest')
}

async function* verifiedBytes(archive: string, sha256: string, size: number) {
  const file = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new UpdateError('transfer')
    if (stat.size !== size) throw new UpdateError('integrity')
    const blockSize = 1024 * 1024
    const read = async (offset: number) => {
      const block = Buffer.allocUnsafe(Math.min(blockSize, size - offset))
      const {bytesRead} = await file.read(block, 0, block.length, offset)
      if (bytesRead !== block.length) throw new UpdateError('transfer')
      return block
    }
    const digest = createHash('sha256')
    const blocks: string[] = []
    for (let offset = 0; offset < size; offset += blockSize) {
      const block = await read(offset)
      digest.update(block)
      blocks.push(hash('sha256', block))
    }
    if (digest.digest('hex') !== sha256) throw new UpdateError('integrity')
    for (const [index, expected] of blocks.entries()) {
      const block = await read(index * blockSize)
      if (hash('sha256', block) !== expected) throw new UpdateError('integrity')
      yield block
    }
  } finally {
    await file.close()
  }
}

export function squirrelInstaller(native: NativeUpdater, verify = verifyArchive): UpdateInstaller {
  let onError: ((cause?: UpdateError) => void) | undefined
  let timeout: UpdateError | undefined
  native.on('error', () => onError?.())

  function stageFrom(url: string, transfer: Transfer) {
    return new Promise<void>((resolve, reject) => {
      let settled = false
      let nativeRejected = false
      const cleanup = () => {
        settled = true
        clearTimeout(deadline)
        onError = undefined
        native.removeListener('update-downloaded', ready)
        native.removeListener('update-not-available', failed)
      }
      const ready = async () => {
        if (!await transfer.delivery) return failed(new UpdateError('transfer'))
        if (settled || nativeRejected) return
        cleanup()
        resolve()
      }
      const failed = async (cause?: UpdateError) => {
        if (!(cause instanceof UpdateError)) {
          nativeRejected = true
          if (transfer.delivery) await transfer.delivery
          cause = new UpdateError('installer')
        }
        if (settled) return
        cleanup()
        reject(cause)
      }
      const deadline = setTimeout(() => {
        timeout = new UpdateError('restart-required')
        failed(timeout)
      }, 120_000).unref()
      onError = failed
      native.once('update-downloaded', ready)
      native.once('update-not-available', failed)
      try {
        native.setFeedURL({url})
        if (!settled) native.checkForUpdates()
      } catch {
        failed()
      }
    })
  }

  return {
    async stage(archive, version, sha256, size) {
      if (timeout) throw timeout
      await verify(archive, version)
      const transfer: Transfer = {}
      const route = `/${randomUUID()}`
      const zip = `${route}/Barkever.zip`
      let host: string
      const server = createServer((req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        if (req.method !== 'GET' || req.headers.host !== host) return res.writeHead(404).end()
        if (req.url === route) {
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({url: `http://${host}${zip}`, name: version, sha256, size}))
        }
        if (req.url !== zip || transfer.delivery) return res.writeHead(404).end()
        const failed = onError
        res.setHeader('Content-Type', 'application/zip')
        res.setHeader('Content-Length', size)
        transfer.delivery = pipeline(verifiedBytes(archive, sha256, size), res).then(() => true, (error) => {
          failed?.(error instanceof UpdateError ? error : new UpdateError('transfer'))
          return false
        })
      })
      try {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        const address = server.address()
        if (!address || typeof address === 'string') throw new Error('Missing native updater address')
        host = `127.0.0.1:${address.port}`
        await stageFrom(`http://${host}${route}`, transfer)
      } finally {
        await new Promise<void>((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        })
      }
    },
    restart(failed) {
      onError = () => {
        onError = undefined
        failed()
      }
      try { native.quitAndInstall() } catch { onError?.() }
    },
  }
}
