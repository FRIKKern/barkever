import {DATASET} from './fixtures-cleanup.ts'
import {verifyFixtureToken} from './backend.ts'
import {seed} from './seed.ts'

export default async function setup() {
  await verifyFixtureToken()
  await seed(DATASET)
  console.log(`e2e dataset ${DATASET} (barkever-test/default), seeded with the fixtures`)
}
