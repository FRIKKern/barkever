import {verifyFixtureToken} from '../backend.ts'
import {seed} from '../seed.ts'
import {j10Dataset} from './server.ts'

export default async function setup() {
  await verifyFixtureToken()
  await seed(j10Dataset())
  console.log(`J10 dataset ${j10Dataset()} (barkever-test/default), seeded with the fixtures, published`)
}
