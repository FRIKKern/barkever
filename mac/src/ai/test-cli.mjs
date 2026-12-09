import {createHash} from 'node:crypto'
import {readFileSync, realpathSync} from 'node:fs'
import {basename, dirname} from 'node:path'

export const cliDigest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

const unitFakes = new Map()
export function allowUnitTestCli(file) {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error('Model CLI fixtures require the Node test runner')
  unitFakes.set(realpathSync(file), cliDigest(file))
}

function e2eDigest(real, name, dir, digests) {
  if (dir && dirname(real) === realpathSync(dir) && basename(real) === name)
    return JSON.parse(digests ?? '{}')[name]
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
  throw new Error('model test guard: refused an unverified model executable')
}
