import {bp, verifyFixtureToken} from '../backend.ts'
import {RUN_DROP_CAP_MS, drop, dropEvery} from '../drop.ts'
import {j10Dataset} from './server.ts'

const dataset = j10Dataset()
await verifyFixtureToken()
if (!(await dropEvery([dataset], (d) => drop(d, bp, 2_000, RUN_DROP_CAP_MS), console.log))) process.exitCode = 1
