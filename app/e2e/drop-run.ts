import {bp, verifyFixtureToken} from './backend.ts'
import {drop} from './drop.ts'

if (!process.env.E2E_DATASET) throw new Error('drop-run needs E2E_DATASET, the dataset this run made')
const {DATASET} = await import('./fixtures-cleanup.ts')
const {ORGANIZE} = await import('./probe.ts')

await verifyFixtureToken()
let gone = true
for (const dataset of [DATASET, ORGANIZE]) {
  const {gone: dropped, said} = await drop(dataset, bp)
  console.log(said)
  gone &&= dropped
}
if (!gone) process.exitCode = 1
