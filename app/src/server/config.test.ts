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

test('Barkpark Cloud defaults to its https origin and refuses plain http outside E2E', () => {
  const config = barkparkConfig({BARKPARK_URL: 'https://barkpark.invalid'})
  assert.deepEqual([config.cloud, config.workspace], ['https://api.barkpark.cloud', 'barkever'])
  assert.equal(barkparkConfig({BARKPARK_URL: 'https://barkpark.invalid', BARKPARK_CLOUD_URL: 'https://cloud.invalid/'}).cloud, 'https://cloud.invalid')
  for (const cloud of ['http://cloud.invalid', 'http://127.0.0.1:8124', 'https://cloud.invalid/path'])
    assert.throws(() => barkparkConfig({BARKPARK_URL: 'https://barkpark.invalid', BARKPARK_CLOUD_URL: cloud}), /BARKPARK_CLOUD_URL/, cloud)
  const e2e = {BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'barkever-test', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'e2e-20261210-01', BARKPARK_URL: 'http://127.0.0.1:8123'}
  const test = barkparkConfig({...e2e, BARKPARK_CLOUD_URL: 'http://127.0.0.1:8124'})
  assert.deepEqual([test.cloud, test.workspace], ['http://127.0.0.1:8124', 'barkever-test'])
})

test('the stand-in Barkpark needs its dev flag, its own dataset and a loopback origin, and never runs in production', () => {
  const standin = {BARKEVER_STANDIN: '1', BARKPARK_DATASET: 'standin', BARKPARK_URL: 'http://127.0.0.1:18300'}
  assert.equal(barkparkConfig(standin).base, 'http://127.0.0.1:18300/w/barkever/p/default')
  assert.throws(() => barkparkConfig({...standin, BARKEVER_STANDIN: undefined}), /BARKEVER_STANDIN=1/)
  assert.throws(() => barkparkConfig({...standin, BARKPARK_DATASET: 'fixtures'}), /standin dataset/)
  assert.throws(() => barkparkConfig({...standin, BARKPARK_URL: 'https://barkpark.invalid'}), /on this machine/)
  for (const flag of [{NODE_ENV: 'production'}, {VERCEL: '1'}]) assert.throws(() => barkparkConfig({...standin, ...flag}), /local dev only/, JSON.stringify(flag))
  const e2e = {BARKEVER_E2E: '1', BARKPARK_WORKSPACE: 'barkever-test', BARKPARK_PROJECT: 'default', BARKPARK_DATASET: 'e2e-20261210-01', BARKPARK_URL: 'http://127.0.0.1:18300'}
  assert.throws(() => barkparkConfig({...e2e, BARKEVER_STANDIN: '1'}), /local dev only/)
})
