import {readFileSync} from 'node:fs'
import {bp} from './backend.ts'
import {testDataset} from '../src/server/e2e-isolation.ts'
import type {Doc} from '../src/replica/note.ts'
import {writeAndPublish, type FixtureDoc} from './write-and-publish.ts'

const repo = (path: string) => new URL(`../../${path}`, import.meta.url)

export function fixtures(): Doc[] {
  return readFileSync(repo('fixtures/notes.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
}

export const publishDocs = (dataset: string, docs: FixtureDoc[]) =>
  writeAndPublish((path, body) => bp(path, {method: 'POST', body: JSON.stringify(body)}), dataset, docs)

export async function seed(dataset: string) {
  testDataset(dataset)
  for (const type of ['notebook', 'note']) {
    const res = await bp(`/v1/schemas/${dataset}`, {method: 'POST', body: readFileSync(repo(`contracts/barkpark/${type}.json`))})
    if (!res.ok) throw new Error(`schema ${type} ${res.status}`)
  }
  await publishDocs(dataset, fixtures())
}
