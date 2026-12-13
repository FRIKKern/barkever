const BARKPARK = 'https://guerrilla.barkpark.cloud'

const TARGET = ['BARKEVER_E2E', 'BARKPARK_WORKSPACE', 'BARKPARK_PROJECT', 'BARKPARK_DATASET', 'BARKPARK_CLOUD_URL'] as const
const PASSED = ['HOME', 'USER', 'LANG', 'TMPDIR'] as const

export function serverEnv(env: NodeJS.ProcessEnv, secret: string, path: string, data?: string): Record<string, string> {
  const origin = env.BARKPARK_URL || BARKPARK
  const out: Record<string, string> = {NODE_ENV: 'production', PATH: path, BARKPARK_URL: origin.trim() || origin, BARKEVER_SESSION_SECRET: secret, BARKEVER_BROWSER_SIGN_IN: '1'}
  for (const key of TARGET) if (env[key]) out[key] = env[key].trim() || env[key]
  for (const key of PASSED) if (env[key]) out[key] = env[key]
  if (data) out.BARKEVER_DATA_DIR = data
  return out
}
