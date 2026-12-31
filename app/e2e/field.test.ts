import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fillField} from './field.ts'

test('a field is filled by its label, and one that can’t be filled is named by its label alone', async () => {
  const calls: unknown[] = []
  let fails = false
  const form = {
    getByLabel: (label: string, options: {exact: boolean}) => ({
      fill: async (value: string) => {
        calls.push([label, options, value])
        if (fails) throw new Error(`Timeout\nCall log:\n  fill("${value}")`)
      },
    }),
  }
  await fillField(form, 'Name', 'typed-value')
  assert.deepEqual(calls, [['Name', {exact: true}, 'typed-value']])
  fails = true
  const error = await fillField(form, 'Name', 'typed-value').then(() => undefined, (e: Error) => e)
  assert.equal(error?.message, 'could not fill the Name field')
  assert.equal(error?.cause, undefined)
  assert.doesNotMatch(String(error?.stack), /typed-value/)
})
