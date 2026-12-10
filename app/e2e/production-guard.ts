import {requireProductionDenial, signInToken, signOutToken} from '../src/server/e2e-isolation.ts'
import {listDatasets, verifyFixtureToken} from './backend.ts'
import {e2eCredential, e2eOrigin} from './environment.ts'

const origin = e2eOrigin()
await verifyFixtureToken()
console.log('BARKEVER_E2E_BARKPARK_TOKEN is refused barkever/production')
const listed = await listDatasets()
await listed.body?.cancel()
if (!listed.ok) throw new Error(`E2E requires BARKEVER_E2E_BARKPARK_TOKEN to read barkever-test/default (received ${listed.status})`)
console.log('BARKEVER_E2E_BARKPARK_TOKEN reads barkever-test/default')
const token = await signInToken(origin, e2eCredential('BARKEVER_E2E_EMAIL'), e2eCredential('BARKEVER_E2E_PASSWORD'))
if (process.env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${token}`)
try {
  await requireProductionDenial(origin, token)
} finally {
  await signOutToken(origin, token)
}
console.log('the session of BARKEVER_E2E_EMAIL is refused barkever/production')
