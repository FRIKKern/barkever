import {E2E_WORKSPACE, requireTestScope, testDataset} from './e2e-isolation.ts'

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
  const raw = need('BARKPARK_URL')
  const url = /^https?:\/\/[^/?#@\\\s]+\/?$/i.test(raw) ? URL.parse(raw) : null
  if (!url || url.href !== `${url.origin}/`) {
    throw new Error('Set BARKPARK_URL to the Barkpark server origin (see app/.env.example).')
  }
  return {
    origin: url.origin,
    base: `${url.origin}/w/${workspace}/p/default`,
    dataset,
    token: () => need('BARKPARK_TOKEN'),
  }
}
