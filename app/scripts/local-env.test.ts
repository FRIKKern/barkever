import {after, test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fillFromBarkparkCli} from './local-env.ts'

const dir = mkdtempSync(join(tmpdir(), 'bk-env-'))
const cfg = join(dir, 'config.json')
after(() => rmSync(dir, {recursive: true, force: true}))
writeFileSync(cfg, JSON.stringify({server: 'https://bp.example', token: 'fake-cli-token'}))

test('fills both from the CLI login when unset', () => {
  const env: NodeJS.ProcessEnv = {}
  fillFromBarkparkCli(env, cfg)
  assert.deepEqual(env, {BARKPARK_URL: 'https://bp.example', BARKPARK_TOKEN: 'fake-cli-token'})
})

test('never pairs the CLI token with another server', () => {
  const env: NodeJS.ProcessEnv = {BARKPARK_URL: 'https://other.example'}
  fillFromBarkparkCli(env, cfg)
  assert.equal(env.BARKPARK_TOKEN, undefined)
})

test('a token already set wins', () => {
  const env: NodeJS.ProcessEnv = {BARKPARK_TOKEN: 'from-env-local'}
  fillFromBarkparkCli(env, cfg)
  assert.equal(env.BARKPARK_TOKEN, 'from-env-local')
})

test('does nothing in CI or on Vercel', () => {
  for (const flag of ['CI', 'VERCEL']) {
    const env: NodeJS.ProcessEnv = {[flag]: '1'}
    fillFromBarkparkCli(env, cfg)
    assert.equal(env.BARKPARK_TOKEN, undefined)
  }
})

test('fills a token for the same canonical origin, including IPv6 and default ports', () => {
  const path = join(dir, 'ipv6.json')
  writeFileSync(path, JSON.stringify({server: 'https://[::1]:443/', token: 'fake-ipv6-token'}))
  const env: NodeJS.ProcessEnv = {BARKPARK_URL: 'https://[::1]'}
  fillFromBarkparkCli(env, path)
  assert.deepEqual(env, {BARKPARK_URL: 'https://[::1]', BARKPARK_TOKEN: 'fake-ipv6-token'})

  const other: NodeJS.ProcessEnv = {BARKPARK_URL: 'https://[::1]:444'}
  fillFromBarkparkCli(other, path)
  assert.deepEqual(other, {BARKPARK_URL: 'https://[::1]:444'})
})

test('ignores malformed config and servers that are not HTTP origins', () => {
  const path = join(dir, 'bad-server.json')
  for (const value of [null, false, [], {}, {server: 42}, ...[
    'ftp://bp.example', 'https://bp.example:65536', 'https://bp.example/w/workspace',
    'https://user@bp.example', 'https://bp.example/?q=1', 'https://bp.example/#fragment',
  ].map((server) => ({server, token: 'fake-cli-token'}))]) {
    writeFileSync(path, JSON.stringify(value))
    const env: NodeJS.ProcessEnv = {}
    fillFromBarkparkCli(env, path)
    assert.deepEqual(env, {}, JSON.stringify(value))
  }
})

test('leaves a missing or malformed CLI token unset', () => {
  const path = join(dir, 'bad-token.json')
  for (const token of [undefined, null, 1, ['fake-cli-token'], '   ']) {
    writeFileSync(path, JSON.stringify({server: 'http://localhost:8080/', token}))
    const env: NodeJS.ProcessEnv = {}
    fillFromBarkparkCli(env, path)
    assert.deepEqual(env, {BARKPARK_URL: 'http://localhost:8080'})
  }
})
