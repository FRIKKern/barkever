import {E2E_WORKSPACE, requireTestScope, testDataset} from './e2e-isolation.ts'

const CLOUD = 'https://api.barkpark.cloud'

function originOf(raw: string): string | undefined {
  const url = /^https?:\/\/[^/?#@\\\s]+\/?$/i.test(raw) ? URL.parse(raw) : null
  return url && url.href === `${url.origin}/` ? url.origin : undefined
}

export function barkparkConfig(env: NodeJS.ProcessEnv = process.env) {
  const e2e = env.BARKEVER_E2E === '1'
  const workspace = e2e ? E2E_WORKSPACE : 'barkever'
  if (e2e) {
    requireTestScope(env.BARKPARK_WORKSPACE, env.BARKPARK_PROJECT)
  } else if ((env.BARKPARK_WORKSPACE || workspace) !== workspace || (env.BARKPARK_PROJECT || 'default') !== 'default') {
    throw new Error('Set BARKPARK_WORKSPACE to barkever and BARKPARK_PROJECT to default.')
  }
  const dataset = e2e ? testDataset(env.BARKPARK_DATASET) : env.BARKPARK_DATASET || 'fixtures'
  if (/[^a-z0-9_-]/i.test(dataset)) throw new Error('Use letters, numbers, hyphens or underscores in BARKPARK_DATASET.')
  const need = (key: string) => {
    const v = env[key]
    if (!v) throw new Error(`missing ${key} (see app/.env.example)`)
    return v
  }
  const url = originOf(need('BARKPARK_URL'))
  if (!url) throw new Error('Set BARKPARK_URL to the Barkpark server origin (see app/.env.example).')
  const cloud = originOf(env.BARKPARK_CLOUD_URL || CLOUD)
  if (!cloud || (!e2e && !cloud.startsWith('https://'))) throw new Error('Set BARKPARK_CLOUD_URL to the Barkpark Cloud https origin, or leave it unset.')
  return {
    origin: url,
    cloud,
    workspace,
    base: `${url}/w/${workspace}/p/default`,
    dataset,
    token: () => need('BARKPARK_TOKEN'),
  }
}
