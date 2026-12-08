import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {serve, type Server, type ServerHandler} from 'srvx'
import {serveStatic} from 'srvx/static'
import {HOST} from './port.ts'

const [port, dist] = process.argv.slice(2) as [string, string]
const parent = process.parentPort
const RETRIES = 25
const STARTUP_MS = 15_000
const ERROR_DELIVERY_MS = 250
const parentPid = process.ppid

const exitIfOrphaned = () => {
  if (parentPid <= 1 || process.ppid !== parentPid) process.exit(1)
}
exitIfOrphaned()
setInterval(exitIfOrphaned, 200).unref()
process.once('SIGTERM', () => process.exit(0))

parent.on('message', (e: {data: {path?: string}}) => {
  if (e.data.path) process.env.PATH = e.data.path
})

async function listen(fetch: ServerHandler): Promise<Server> {
  const server = serve({
    port: Number(port), hostname: HOST, silent: true, manual: true, gracefulShutdown: false,
    fetch, middleware: [serveStatic({dir: join(dist, 'client')})],
  })
  for (let tries = 0; ; tries++) {
    try {
      await server.serve()
      return server
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
      if (tries === RETRIES) throw new Error(`Port ${port} is used by another app. Quit that app, then open Barkever again.`)
      await sleep(200)
    }
  }
}

let startupFailed = false
function fail(message: string) {
  if (startupFailed) return
  startupFailed = true
  parent.postMessage({error: message})
  setTimeout(() => process.exit(1), ERROR_DELIVERY_MS)
}

const deadline = setTimeout(() => fail('The Barkever server took too long to start.'), STARTUP_MS)
try {
  if (!Number.isInteger(Number(port)) || Number(port) < 1025 || Number(port) > 65535)
    throw new Error('The saved Barkever port is out of range.')
  const start = (await import(pathToFileURL(join(dist, 'server/server.js')).href)).default as {fetch: ServerHandler}
  if (typeof start?.fetch !== 'function') throw new Error('The bundled Barkever server has no fetch handler.')
  if (!startupFailed) {
    const server = await listen((req) => start.fetch(req))
    if (!startupFailed) parent.postMessage({ready: server.url})
  }
} catch (e) {
  fail(e instanceof Error ? e.message : String(e))
} finally {
  clearTimeout(deadline)
}
