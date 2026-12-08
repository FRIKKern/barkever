import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createReadStream} from 'node:fs'
import {stat, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {dirname, join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {promisify} from 'node:util'
import type {UpdateInstaller} from './updater.ts'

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

export function squirrelInstaller(native: NativeUpdater, verify = verifyArchive): UpdateInstaller {
  let onError: (() => void) | undefined
  let timedOut = false
  native.on('error', () => onError?.())

  function stageFrom(url: string) {
    return new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        settled = true
        clearTimeout(deadline)
        onError = undefined
        native.removeListener('update-downloaded', ready)
        native.removeListener('update-not-available', failed)
      }
      const ready = () => { cleanup(); resolve() }
      const failed = () => { cleanup(); reject(new Error('Native updater could not stage the update')) }
      const deadline = setTimeout(() => {
        timedOut = true
        failed()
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
    async stage(archive, version, sha256) {
      if (timedOut) throw new Error('Native updater timed out')
      await verify(archive, version)
      const {size} = await stat(archive)
      const route = `/${randomUUID()}`
      const zip = `${route}/Barkever.zip`
      let host: string
      const server = createServer((req, res) => {
        if (req.method !== 'GET' || req.headers.host !== host) return res.writeHead(404).end()
        res.setHeader('Cache-Control', 'no-store')
        if (req.url === route) {
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({url: `http://${host}${zip}`, name: version, sha256, size}))
        }
        if (req.url !== zip) return res.writeHead(404).end()
        res.writeHead(200, {'Content-Type': 'application/zip', 'Content-Length': size})
        void pipeline(createReadStream(archive), res).catch(() => {})
      })
      try {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        const address = server.address()
        if (!address || typeof address === 'string') throw new Error('Missing native updater address')
        host = `127.0.0.1:${address.port}`
        await stageFrom(`http://${host}${route}`)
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
