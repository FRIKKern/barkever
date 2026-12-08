import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {Conflict} from './model.ts'
import {groups} from './versions.ts'

const copy = (_key: string, at: string, by = 'A'): Conflict => ({_key, at, by, clash: ['title']})

test('versions choose the newest instant in a group and sort groups by that instant', () => {
  const old = copy('old', '2026-11-18T12:00:00+02:00')
  const latest = copy('latest', '2026-11-18T10:00:00.900Z')
  const middle = copy('middle', '2026-11-18T10:00:00.005Z', 'B')
  const unknown = copy('unknown', 'unknown', 'C')
  assert.deepEqual(groups([old, unknown, middle, latest]), [
    {latest, earlier: [old]}, {latest: middle, earlier: []}, {latest: unknown, earlier: []},
  ])
})
