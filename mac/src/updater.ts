import {createHash} from 'node:crypto'
import {createWriteStream} from 'node:fs'
import {mkdtemp, rename, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {pipeline} from 'node:stream/promises'

type Failure = 'version' | 'version-format' | 'transport' | 'feed' | 'manifest' | 'download' | 'integrity' | 'transfer' | 'installer' | 'restart-required'

export type UpdateState =
  | {status: 'disabled' | 'idle' | 'checking' | 'current' | 'installing'}
  | {status: 'ready'; version: string}
  | {status: 'error'; reason: Failure}

export type UpdateInstaller = {
  stage: (archive: string, version: string, sha256: string, size: number) => Promise<void>
  restart: (onError: () => void) => void
}

type Options = {
  platform: string
  packaged: boolean
  signed: boolean
  testMode: boolean
  version: string
  feed: string
  feedOverride?: string
  temp: string
  installer: UpdateInstaller
  report?: (state: UpdateState) => void
}

export class UpdateError extends Error {
  readonly reason: Failure

  constructor(reason: Failure) {
    super(reason)
    this.reason = reason
  }
}

const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const numeric = /^[0-9]+$/

function parseVersion(value: unknown, reason: 'version' | 'manifest') {
  const parts = typeof value === 'string' ? SEMVER.exec(value) : null
  if (!parts || parts[0] !== value) throw new UpdateError(reason)
  const prerelease = parts[4]?.split('.') ?? []
  if (prerelease.some((id) => /^0[0-9]+$/.test(id))) throw new UpdateError(reason)
  return {core: parts.slice(1, 4).map(BigInt), prerelease}
}

function newer(target: ReturnType<typeof parseVersion>, current: ReturnType<typeof parseVersion>) {
  for (const [index, number] of target.core.entries()) {
    if (number !== current.core[index]) return number > current.core[index]
  }
  if (!target.prerelease.length || !current.prerelease.length) return !target.prerelease.length && Boolean(current.prerelease.length)
  for (const [index, id] of target.prerelease.entries()) {
    const other = current.prerelease[index]
    if (other === undefined) return true
    if (id === other) continue
    const idNumeric = numeric.test(id)
    const otherNumeric = numeric.test(other)
    if (idNumeric !== otherNumeric) return otherNumeric
    return idNumeric ? BigInt(id) > BigInt(other) : id > other
  }
  return false
}

function resourceUrl(value: string, allowLoopback: boolean, base?: URL) {
  const url = URL.parse(value, base)
  if (!url || url.username || url.password || url.hash) throw new UpdateError('transport')
  if (url.protocol === 'https:') return url
  if (allowLoopback && url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)) return url
  throw new UpdateError('transport')
}

async function request(url: URL, signal: AbortSignal): Promise<Response> {
  for (let hop = 0; ; hop++) {
    const response = await fetch(url, {redirect: 'manual', cache: 'no-store', signal})
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    await response.body?.cancel()
    const location = response.headers.get('location')
    if (!location || hop === 4) throw new UpdateError('transport')
    url = resourceUrl(location, url.protocol === 'http:', url)
  }
}

async function* responseBytes(response: Response, maxBytes: number) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing response body')
  let size = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) return
      size += value.byteLength
      if (size > maxBytes) throw new Error('Response is too large')
      yield value
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function manifest(response: Response) {
  const chunks: Uint8Array[] = []
  for await (const chunk of responseBytes(response, 64 * 1024)) chunks.push(chunk)
  const value: unknown = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)))
  if (!value || typeof value !== 'object' || !('version' in value) || typeof value.version !== 'string' ||
    !('url' in value) || typeof value.url !== 'string' || !value.url.trim() ||
    !('sha256' in value) || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256)) throw new UpdateError('manifest')
  return {version: value.version, url: value.url, sha256: value.sha256.toLowerCase()}
}

async function saveArchive(url: URL, path: string, expected: string) {
  const response = await request(url, AbortSignal.timeout(5 * 60_000))
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new UpdateError('download')
  }
  let size = 0
  const hash = createHash('sha256')
  const chunks = responseBytes(response, 1024 ** 3)
  await pipeline(chunks, async function* (input) {
    for await (const chunk of input) {
      size += chunk.byteLength
      hash.update(chunk)
      yield chunk
    }
  }, createWriteStream(path, {flags: 'wx', mode: 0o600}))
  if (hash.digest('hex') !== expected) throw new UpdateError('integrity')
  return size
}

export function createUpdater(options: Options) {
  const {feedOverride, installer} = options
  const enabled = options.platform === 'darwin' && (Boolean(feedOverride) || (options.packaged && options.signed && !options.testMode))
  let state: UpdateState = {status: enabled ? 'idle' : 'disabled'}
  let pending: Promise<UpdateState> | undefined

  function report(next: UpdateState) {
    state = next
    options.report?.(next)
    return next
  }

  async function check() {
    report({status: 'checking'})
    let phase: Failure = 'feed'
    let directory: string | undefined
    let result: UpdateState
    try {
      const current = parseVersion(options.version, 'version')
      const feed = resourceUrl(feedOverride || options.feed, Boolean(feedOverride))
      const response = await request(feed, AbortSignal.timeout(15_000))
      if (response.status === 204) return report({status: 'current'})
      if (response.status !== 200) {
        await response.body?.cancel()
        throw new UpdateError('feed')
      }
      phase = 'manifest'
      const release = await manifest(response)
      const target = parseVersion(release.version, 'manifest')
      if (!newer(target, current)) return report({status: 'current'})
      if (options.version !== current.core.join('.') || release.version !== target.core.join('.')) throw new UpdateError('version-format')
      const artifact = resourceUrl(release.url, feed.protocol === 'http:', feed)
      phase = 'download'
      directory = await mkdtemp(join(options.temp, 'barkever-update-'))
      const partial = join(directory, 'download.part')
      const archive = join(directory, 'Barkever.zip')
      const size = await saveArchive(artifact, partial, release.sha256)
      await rename(partial, archive)
      phase = 'installer'
      await installer.stage(archive, release.version, release.sha256, size)
      result = {status: 'ready', version: release.version}
    } catch (error) {
      result = {status: 'error', reason: error instanceof UpdateError ? error.reason : phase}
    } finally {
      if (directory) await rm(directory, {recursive: true, force: true}).catch(() => {})
    }
    return report(result)
  }

  return {
    get state() { return state },
    check() {
      if (!enabled || state.status === 'ready' || state.status === 'installing') return Promise.resolve(state)
      if (state.status === 'error' && state.reason === 'restart-required') return Promise.resolve(state)
      pending ??= Promise.resolve().then(check).finally(() => { pending = undefined })
      return pending
    },
    install() {
      if (state.status !== 'ready') return
      report({status: 'installing'})
      const failed = () => report({status: 'error', reason: 'installer'})
      try { installer.restart(failed) } catch { failed() }
    },
  }
}
