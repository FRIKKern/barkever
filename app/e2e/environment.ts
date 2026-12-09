import {fileURLToPath} from 'node:url'
import {loadEnv} from 'vite'
import {allowTestBarkpark} from '../../mac/src/ai/model-test-network.cjs'
import {E2E_PROJECT, E2E_WORKSPACE, requireTestScope, testDataset} from '../src/server/e2e-isolation.ts'

export const APP = fileURLToPath(new URL('..', import.meta.url))

export function e2eValue(key: 'BARKPARK_URL' | `BARKEVER_E2E_${string}`, env: NodeJS.ProcessEnv = process.env, dir = APP): string | undefined {
  if (key in env) return env[key]
  return loadEnv('', dir, key)[key]
}

export function e2eCredential(key: `BARKEVER_E2E_${string}`): string {
  const value = e2eValue(key)
  if (!value) throw new Error(`E2E needs ${key} for barkever-test (see app/.env.example)`)
  return value
}

export function e2eOrigin(env: NodeJS.ProcessEnv = process.env): string {
  requireTestScope(env.BARKPARK_WORKSPACE ?? E2E_WORKSPACE, env.BARKPARK_PROJECT ?? E2E_PROJECT)
  if (env.BARKPARK_DATASET !== undefined) testDataset(env.BARKPARK_DATASET)
  const address = e2eValue('BARKPARK_URL', env)
  const origin = address && URL.parse(address)
  if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error('E2E requires BARKPARK_URL to be a Barkpark server origin (see app/.env.example)')
  }
  allowTestBarkpark(origin.origin)
  return origin.origin
}

export function e2eAppEnv(dataset: string, env: NodeJS.ProcessEnv = process.env) {
  return {
    BARKEVER_E2E: '1',
    BARKPARK_URL: e2eOrigin(env),
    BARKPARK_WORKSPACE: E2E_WORKSPACE,
    BARKPARK_PROJECT: E2E_PROJECT,
    BARKPARK_DATASET: testDataset(dataset),
    BARKPARK_TOKEN: '',
    BARKEVER_SHARED_TOKEN: '',
  }
}
