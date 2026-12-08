import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {testDir} from './ai/fakes.ts'
import {installPort, savedPort} from './port.ts'
import {serverEnv} from './server-env.ts'
import {loginShellPath, mergePath, pathFromShell} from './shell-path.ts'

test('two first calls agree on one port and later calls reuse it', async () => {
  const file = join(testDir('barkever-port-'), 'port')
  const ports = await Promise.all([installPort(file, async () => 41001), installPort(file, async () => 41002)])
  assert.deepEqual(ports, [41001, 41001])
  assert.equal(savedPort(file), 41001)
  assert.equal(await installPort(file, async () => assert.fail('The port is already set')), 41001)
})

test('a port file holds a decimal port above 1024', () => {
  const file = join(testDir('barkever-port-'), 'port')
  assert.equal(savedPort(file), undefined)
  for (const invalid of ['1024', '65536', '0x1234', '3e4', '2048.0']) {
    writeFileSync(file, `${invalid}\n`)
    assert.equal(savedPort(file), undefined, invalid)
  }
  writeFileSync(file, ' 65535\n')
  assert.equal(savedPort(file), 65535)
})

test('the shell can print banners around a PATH with spaces, quotes and non-ASCII characters', async () => {
  const shell = join(testDir('barkever-shell-'), 'fåke shell')
  const path = ` /tmp/År "quoted":/tmp/$tools\n__BARKEVER_PATH__:/tmp/last `
  writeFileSync(shell, `#!/bin/sh\nPATH='${path}'\nexport PATH\nprintf 'hello __BARKEVER_PATH__\n'\n/bin/sh -c "$2"\nprintf '\nbye __BARKEVER_PATH__\n'\n`, {mode: 0o700})
  assert.equal(await loginShellPath(shell), path)
  assert.equal(pathFromShell('banner with __BARKEVER_PATH__\n/usr/bin\n'), undefined)
  assert.equal(mergePath(path, '/usr/bin::/usr/bin'), `${path}:/usr/bin`)
})

test('the server normalizes config values while preserving paths and the environment allowlist', () => {
  const env = serverEnv({
    BARKPARK_URL: '  https://example.test  ',
    BARKEVER_E2E: ' 1 ',
    BARKPARK_WORKSPACE: ' barkever-test ',
    BARKPARK_PROJECT: ' default ',
    BARKPARK_DATASET: ' e2e-20261208-01 ',
    BARKPARK_TOKEN: 'fixture-only',
    HOME: '/Users/Åse ',
    TMPDIR: '/tmp/folder ',
  }, 'fixture', ' /bin:/tmp/År ')
  assert.deepEqual(env, {
    NODE_ENV: 'production',
    PATH: ' /bin:/tmp/År ',
    BARKPARK_URL: 'https://example.test',
    BARKEVER_SESSION_SECRET: 'fixture',
    BARKEVER_E2E: '1',
    BARKPARK_WORKSPACE: 'barkever-test',
    BARKPARK_PROJECT: 'default',
    BARKPARK_DATASET: 'e2e-20261208-01',
    HOME: '/Users/Åse ',
    TMPDIR: '/tmp/folder ',
  })
  assert.equal(serverEnv({BARKPARK_URL: ' \t '}, 'fixture', '/bin').BARKPARK_URL, serverEnv({}, 'fixture', '/bin').BARKPARK_URL)
  assert.equal(serverEnv({BARKPARK_DATASET: ' \t '}, 'fixture', '/bin').BARKPARK_DATASET, ' \t ')
})
