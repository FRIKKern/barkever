import {bp, verifyFixtureToken} from './backend.ts'
import {RUN_DROP_CAP_MS, drop, dropEvery} from './drop.ts'

if (!process.env.E2E_DATASET) throw new Error('drop-run needs E2E_DATASET, the dataset this run made')
const {DATASET} = await import('./fixtures-cleanup.ts')
const {ORGANIZE} = await import('./probe.ts')

await verifyFixtureToken()
if (!(await dropEvery([DATASET, ORGANIZE], (dataset) => drop(dataset, bp, 2_000, RUN_DROP_CAP_MS), console.log))) process.exitCode = 1
