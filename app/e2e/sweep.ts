import {bp, listDatasets, verifyFixtureToken} from './backend.ts'
import {drop, sweep} from './drop.ts'

await verifyFixtureToken()
const listed = await listDatasets()
if (!(await sweep(listed, Date.now(), process.argv.includes('--yes'), (name) => drop(name, bp), console.log))) process.exitCode = 1
