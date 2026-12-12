// npm run dev:standin  — the stand-in Barkpark plus `vite dev` pointed at it (see CONTRIBUTING.md).
// npm run standin      — the stand-in alone, headless, for curl.
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {freePort, requireStandinEnv, STANDIN_APP_PORT, startStandin, type Standin} from './standin.ts'

const APP = fileURLToPath(new URL('..', import.meta.url))
const DROP = /^(BARKEVER_E2E|BARKPARK_CLOUD_URL|BARKEVER_SESSION_SECRET$)/

export function appEnv(standin: Pick<Standin, 'url' | 'token' | 'dataset'>, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(env).filter(([k]) => !DROP.test(k)))
  return {
    ...kept,
    BARKEVER_STANDIN: '1',
    BARKEVER_SHARED_TOKEN: '1',
    BARKPARK_URL: standin.url,
    BARKPARK_TOKEN: standin.token,
    BARKPARK_WORKSPACE: 'barkever',
    BARKPARK_PROJECT: 'default',
    BARKPARK_DATASET: standin.dataset,
  }
}

const port = (name: string) => (process.env[name] ? Number(process.env[name]) : undefined)

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    requireStandinEnv()
  } catch (e) {
    console.error(`dev:standin: ${(e as Error).message}`)
    process.exit(2)
  }
  const appToo = !process.argv.includes('--no-app')
  const editor = process.env.BARKEVER_STANDIN_EDITOR === 'off' ? 'off' : undefined
  const standin = await startStandin({port: port('BARKEVER_STANDIN_PORT'), editor})
  const lines = [
    `stand-in Barkpark  ${standin.url}  (dataset ${standin.dataset}: ${standin.notebooks.length} notebooks, ${standin.notes.length} notes)`,
    `force a failure    curl -sX POST ${standin.url}/__standin/fail -d '{"op":"mutate","status":507}'`,
    `clear it           curl -sX DELETE ${standin.url}/__standin/fail`,
    `edit from "another device"  curl -sX POST ${standin.url}/__standin/edit -d '{"id":"fx-note-00","set":{"title":"Changed elsewhere"}}'`,
  ]
  let stopping = false
  const stop = async (code: number) => {
    if (stopping) return
    stopping = true
    await standin.close()
    process.exit(code)
  }
  if (!appToo) {
    console.log(`${lines.join('\n')}\ntoken (curl -H "authorization: Bearer …")  ${standin.token}`)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop(0))
  } else {
    const appPort = await freePort(port('BARKEVER_STANDIN_APP_PORT') ?? STANDIN_APP_PORT)
    console.log(`${lines.join('\n')}\napp                http://localhost:${appPort}\n`)
    const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--port', String(appPort), '--strictPort'], {cwd: APP, env: appEnv(standin), stdio: 'inherit'})
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => vite.kill(signal))
    vite.on('exit', (code) => void stop(code ?? 0))
  }
}
