import {readFileSync} from 'node:fs'
import {bp} from './backend.ts'
import {testDataset} from '../src/server/e2e-isolation.ts'
import type {Doc} from '../src/replica/note.ts'
import {IN_TEST_CAP_MS, SEED_CAP_MS, oneJob, writeAndPublish, type FixtureDoc} from './write-and-publish.ts'

const repo = (path: string) => new URL(`../../${path}`, import.meta.url)

export function fixtures(): Doc[] {
  return readFileSync(repo('fixtures/notes.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
}

export const job = (capMs: number) => oneJob((path, body, signal) => bp(path, {method: 'POST', body: JSON.stringify(body), signal}), capMs)

export const publishDocs = (dataset: string, docs: FixtureDoc[], send = job(IN_TEST_CAP_MS)) => writeAndPublish(send, dataset, docs)

export async function seed(dataset: string, send = job(SEED_CAP_MS)) {
  testDataset(dataset)
  for (const type of ['notebook', 'note']) {
    const res = await send(`/v1/schemas/${dataset}`, JSON.parse(readFileSync(repo(`contracts/barkpark/${type}.json`), 'utf8')))
    if (!res.ok) throw new Error(`schema ${type} ${res.status}`)
  }
  await publishDocs(dataset, fixtures(), send)
}
