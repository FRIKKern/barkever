import assert from 'node:assert/strict'
import {test} from 'node:test'
import {barkparkConfig} from './config.ts'

test('Barkpark accepts an HTTP origin with a port and an optional slash', () => {
  assert.equal(barkparkConfig({BARKPARK_URL: 'http://[::1]:8080/'}).origin, 'http://[::1]:8080')
  assert.equal(barkparkConfig({BARKPARK_URL: 'https://barkpark.invalid'}).origin, 'https://barkpark.invalid')
})

test('Barkpark requires an origin even when URL parsing would erase the extra syntax', () => {
  for (const url of ['https:barkpark.invalid', 'https:///barkpark.invalid', 'https://barkpark.invalid/.', 'https://barkpark.invalid/a/..', 'https://barkpark.invalid/?', 'https://barkpark.invalid/#', 'https://user@barkpark.invalid', 'https://@barkpark.invalid']) {
    assert.throws(() => barkparkConfig({BARKPARK_URL: url}), /server origin/, url)
  }
})
