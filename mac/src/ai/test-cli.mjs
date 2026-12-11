import {createHash} from 'node:crypto'
import {readFileSync, realpathSync, writeSync} from 'node:fs'
import {basename, dirname} from 'node:path'
import {isMainThread} from 'node:worker_threads'

export const cliDigest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

const unitFakes = (globalThis[Symbol.for('barkever.modelTestClis')] ??= new Map())
export function allowUnitTestCli(file) {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error('Model CLI fixtures require the Node test runner')
  unitFakes.set(realpathSync(file), cliDigest(file))
}

function e2eDigest(real, name, dir, digests) {
  if (dir && dirname(real) === realpathSync(dir) && basename(real) === name)
    return JSON.parse(digests ?? '{}')[name]
}

function refuse(file) {
  writeSync(2, `model test guard: refused an unverified model executable ${basename(file)}; tests may run only the registered fake CLIs\n`)
  if (!isMainThread) process.kill(process.pid, 'SIGKILL')
  process.exit(1)
}

export function verifiedCli(file) {
  const {NODE_TEST_CONTEXT, BARKEVER_E2E, BARKEVER_TEST_AI_BIN, BARKEVER_TEST_AI_DIGESTS} = process.env
  if (!NODE_TEST_CONTEXT && BARKEVER_E2E !== '1' && BARKEVER_TEST_AI_BIN === undefined) return file
  try {
    const real = realpathSync(file)
    const name = basename(file)
    const expected = NODE_TEST_CONTEXT ? unitFakes.get(real) :
      e2eDigest(real, name, BARKEVER_TEST_AI_BIN, BARKEVER_TEST_AI_DIGESTS)
    if (expected && cliDigest(real) === expected) return real
  } catch {}
  return refuse(file)
}
