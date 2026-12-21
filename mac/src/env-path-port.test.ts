import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import fs, {linkSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {Worker} from 'node:worker_threads'
import {barkparkConfig} from '../../app/src/server/config.ts'
import {testDir} from './ai/fakes.ts'
import {childEnv, findTool} from './ai/provider.ts'
import {installPort, savedPort} from './port.ts'
import {serverEnv} from './server-env.ts'
import {knownPath, loginShellPath, mergePath, pathFromShell} from './shell-path.ts'

test('two first calls agree on one port and later calls reuse it', async () => {
  const file = join(testDir('barkever-port-'), 'port')
  const ports = await Promise.all([installPort(file, async () => 41001), installPort(file, async () => 41002)])
  assert.deepEqual(ports, [41001, 41001])
  assert.equal(savedPort(file), 41001)
  assert.equal(await installPort(file, async () => assert.fail('The port is already set')), 41001)
})

test('a competing port published before the link wins', async (t) => {
  const dir = testDir('barkever-port-')
  const file = join(dir, 'port')
  const link = fs.linkSync
  t.mock.method(fs, 'linkSync', (tmp: string, target: string) => {
    assert.equal(dirname(tmp), dir)
    assert.equal(readFileSync(tmp, 'utf8'), '41001\n')
    writeFileSync(file, '41002\n', {flag: 'wx'})
    link(tmp, target)
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })

  assert.equal(await installPort(file, async () => 41001), 41002)
  assert.equal(savedPort(file), 41002)
  assert.deepEqual(readdirSync(dir), ['port'])
})

test('installing over a corrupt port replaces the file atomically', async () => {
  const dir = testDir('barkever-port-')
  const file = join(dir, 'port')
  const original = join(dir, 'original')
  writeFileSync(file, 'corrupt\n')
  linkSync(file, original)

  assert.equal(await installPort(file, async () => 41001), 41001)
  assert.equal(readFileSync(file, 'utf8'), '41001\n')
  assert.equal(readFileSync(original, 'utf8'), 'corrupt\n')
  assert.deepEqual(readdirSync(dir).sort(), ['original', 'port'])
})

test('concurrent repairs agree after both callers read the corrupt port', {timeout: 30_000}, async (t) => {
  const dir = testDir('barkever-port-')
  const file = join(dir, 'port')
  writeFileSync(file, 'corrupt\n')
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const workers = [41001, 41002].map((port) => new Worker(`
    const fs = require('node:fs')
    const {syncBuiltinESMExports} = require('node:module')
    const {parentPort, workerData: {file, gate, moduleUrl, port}} = require('node:worker_threads')
    const read = fs.readFileSync
    let corruptReads = 0
    fs.readFileSync = (...args) => {
      const value = read(...args)
      if (args[0] === file && value === 'corrupt\\n' && ++corruptReads === 2) {
        parentPort.postMessage('corrupt read')
        if (Atomics.wait(gate, 0, 0, 30_000) === 'timed-out') throw new Error('Repair gate timed out')
      }
      return value
    }
    syncBuiltinESMExports()
    import(moduleUrl).then(async ({installPort}) => {
      parentPort.postMessage(await installPort(file, async () => port))
    }).catch((error) => { throw error })
  `, {eval: true, workerData: {file, gate, moduleUrl: new URL('./port.ts', import.meta.url).href, port}}))
  t.after(async () => { await Promise.all(workers.map((worker) => worker.terminate())) })

  assert.deepEqual(await Promise.all(workers.map((worker) => once(worker, 'message'))), [['corrupt read'], ['corrupt read']])
  const results = Promise.all(workers.map((worker) => once(worker, 'message')))
  Atomics.store(gate, 0, 1)
  Atomics.notify(gate, 0)

  const [[first], [second]] = await results
  assert.ok(first === 41001 || first === 41002)
  assert.equal(second, first)
  assert.equal(savedPort(file), first)
  assert.deepEqual(readdirSync(dir), ['port'])
})

test('a later caller completes an interrupted corrupt port repair', async () => {
  const dir = testDir('barkever-port-')
  const file = join(dir, 'port')
  writeFileSync(file, 'corrupt\n')
  writeFileSync(`${file}.repair`, '41002\n')

  assert.equal(await installPort(file, async () => 41001), 41002)
  assert.equal(savedPort(file), 41002)
  assert.deepEqual(readdirSync(dir), ['port'])
})

test('temporary file cleanup preserves the publication error', async (t) => {
  const dir = testDir('barkever-port-')
  const file = join(dir, 'port')
  const publishError = Object.assign(new Error('link failed'), {code: 'EACCES'})
  const unlink = fs.unlinkSync
  t.mock.method(fs, 'linkSync', () => { throw publishError })
  const cleanup = t.mock.method(fs, 'unlinkSync', (tmp: string) => {
    unlink(tmp)
    throw new Error('cleanup failed')
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })

  await assert.rejects(installPort(file, async () => 41001), (error) => error === publishError)
  assert.equal(cleanup.mock.callCount(), 1)
  assert.deepEqual(readdirSync(dir), [])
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

test('CLI wrappers can use system tools before the login shell responds when PATH is missing', () => {
  const home = testDir('barkever-home-')
  const bin = join(home, '.local', 'bin')
  mkdirSync(bin, {recursive: true})
  const wrapper = join(bin, 'barkever-probe')
  writeFileSync(wrapper, '#!/usr/bin/env sh\ndirname "$0"\n', {mode: 0o700})

  for (const PATH of [undefined, '', '  ', '::']) {
    const env = {HOME: home, PATH}
    const path = knownPath(env)
    assert.equal(findTool('barkever-probe', path), wrapper)
    assert.equal(execFileSync(wrapper, {env: childEnv(env, path), encoding: 'utf8'}).trim(), bin)
  }
  assert.equal(knownPath({HOME: home, PATH: '/custom/bin'}), `/custom/bin:${bin}:/opt/homebrew/bin:/usr/local/bin`)
})

test('the shell can print banners around a PATH with spaces, quotes and non-ASCII characters', async () => {
  const shell = join(testDir('barkever-shell-'), 'fåke shell')
  const path = ` /tmp/År "quoted":/tmp/$tools\n__BARKEVER_PATH__:/tmp/last `
  writeFileSync(shell, `#!/bin/sh\nPATH='${path}'\nexport PATH\nprintf 'hello __BARKEVER_PATH__\n'\n/bin/sh -c "$2"\nprintf '\nbye __BARKEVER_PATH__\n'\n`, {mode: 0o700})
  assert.equal(await loginShellPath(shell), path)
  assert.equal(pathFromShell('banner with __BARKEVER_PATH__\n/usr/bin\n'), undefined)
  assert.equal(mergePath(path, '/usr/bin::/usr/bin'), `${path}:/usr/bin`)
})

test('a login shell that prompts for input reads end of input instead of waiting out the timeout', async () => {
  const shell = join(testDir('barkever-shell-'), 'prompting shell')
  writeFileSync(shell, `#!/bin/sh\nread answer\nPATH=/tmp/after-prompt\nexport PATH\n/bin/sh -c "$2"\n`, {mode: 0o700})
  assert.equal(await loginShellPath(shell, 3000), '/tmp/after-prompt')
})

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('a login shell that exits with its PATH printed is read at once, even when a background job keeps output open', async () => {
  const shell = join(testDir('barkever-shell-'), 'backgrounding shell')
  const pidFile = `${shell}.pid`
  writeFileSync(shell, `#!/bin/sh\n/bin/sleep 30 &\necho $! > "$0.pid"\nPATH=/tmp/with-background-job\nexport PATH\n/bin/sh -c "$2"\n`, {mode: 0o700})
  let pid: number | undefined
  try {
    const started = Date.now()
    assert.equal(await loginShellPath(shell, 5000), '/tmp/with-background-job')
    assert.ok(Date.now() - started < 2500, `took ${Date.now() - started} ms`)
    pid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(pid > 0)
    assert.equal(alive(pid), true, 'the probe stopped a job the startup files left running after the shell exited')
  } finally {
    pid ??= Number(readFileSync(pidFile, {encoding: 'utf8', flag: 'a+'})) || undefined
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

test('a login shell that exits with an empty PATH settles at once and leaves a background job alone', async () => {
  const shell = join(testDir('barkever-shell-'), 'empty path shell')
  const pidFile = `${shell}.pid`
  writeFileSync(shell, `#!/bin/sh\n/bin/sleep 30 &\necho $! > "$0.pid"\nPATH=\nexport PATH\n/bin/sh -c "$2"\n`, {mode: 0o700})
  let pid: number | undefined
  try {
    const started = Date.now()
    assert.equal(await loginShellPath(shell, 5000), undefined)
    assert.ok(Date.now() - started < 2500, `took ${Date.now() - started} ms`)
    pid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(pid > 0)
    assert.equal(alive(pid), true, 'the probe stopped a job the startup files left running after the shell exited')
  } finally {
    pid ??= Number(readFileSync(pidFile, {encoding: 'utf8', flag: 'a+'})) || undefined
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

test('the login shell timeout stops an interactive shell that ignores SIGTERM, and what its startup files started', async () => {
  const shell = join(testDir('barkever-shell-'), 'stuck shell')
  const pidFile = `${shell}.pid`
  writeFileSync(shell, `#!/bin/sh\ntrap '' TERM\nsleep 30 &\necho $! > "$0.pid"\nwait\n/bin/sh -c "$2"\n`, {mode: 0o700})
  let pid: number | undefined
  try {
    const started = Date.now()
    assert.equal(await loginShellPath(shell, 2000), undefined)
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`)
    pid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(pid > 0)
    for (let wait = 0; alive(pid) && wait < 2000; wait += 50) await new Promise((r) => setTimeout(r, 50))
    assert.equal(alive(pid), false, 'the startup file subprocess outlived the timeout')
  } finally {
    pid ??= Number(readFileSync(pidFile, {encoding: 'utf8', flag: 'a+'})) || undefined
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

test('login shell output is capped at 1 MiB in bytes, not characters', async () => {
  const shell = join(testDir('barkever-shell-'), 'chatty shell')
  // 600,000 two-byte characters: under the cap as a string length, over it in bytes.
  writeFileSync(shell, `#!/bin/sh\n/usr/bin/perl -e 'binmode STDOUT; print "\\xc3\\xa5" x 600000'\n/bin/sh -c "$2"\n`, {mode: 0o700})
  assert.equal(await loginShellPath(shell, 10_000), undefined)
})

test('after the timeout the probe lets go of its output, so a writer outside the process group stops', async () => {
  const shell = join(testDir('barkever-shell-'), 'escaping shell')
  const pidFile = `${shell}.pid`
  const writer = `open my $f, q(>), $ARGV[0] or die; print $f $$; close $f; POSIX::setsid(); $| = 1; while (1) { print q(x) x 1024; select(undef, undef, undef, 0.01) }`
  writeFileSync(shell, `#!/bin/sh\ntrap '' TERM\n/usr/bin/perl -MPOSIX -e '${writer}' "$0.pid" &\nwait\n`, {mode: 0o700})
  let pid: number | undefined
  try {
    assert.equal(await loginShellPath(shell, 2000), undefined)
    pid = Number(readFileSync(pidFile, 'utf8'))
    assert.ok(pid > 0)
    for (let wait = 0; alive(pid) && wait < 3000; wait += 50) await new Promise((r) => setTimeout(r, 50))
    assert.equal(alive(pid), false, 'the escaped writer still holds the output open')
  } finally {
    pid ??= Number(readFileSync(pidFile, {encoding: 'utf8', flag: 'a+'})) || undefined
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL')
  }
})

test('the server normalizes config values while preserving paths and the environment allowlist', () => {
  const env = serverEnv({
    BARKPARK_URL: '  https://example.test  ',
    BARKEVER_E2E: ' 1 ',
    BARKPARK_WORKSPACE: ' barkever-test ',
    BARKPARK_PROJECT: ' default ',
    BARKPARK_DATASET: ' e2e-20261208-01 ',
    BARKPARK_CLOUD_URL: ' http://127.0.0.1:8124 ',
    BARKPARK_TOKEN: 'fixture-only',
    HOME: '/Users/Åse ',
    TMPDIR: '/tmp/folder ',
  }, 'fixture', ' /bin:/tmp/År ')
  assert.deepEqual(env, {
    NODE_ENV: 'production',
    PATH: ' /bin:/tmp/År ',
    BARKPARK_URL: 'https://example.test',
    BARKEVER_SESSION_SECRET: 'fixture',
    BARKEVER_BROWSER_SIGN_IN: '1',
    BARKEVER_E2E: '1',
    BARKPARK_WORKSPACE: 'barkever-test',
    BARKPARK_PROJECT: 'default',
    BARKPARK_DATASET: 'e2e-20261208-01',
    BARKPARK_CLOUD_URL: 'http://127.0.0.1:8124',
    HOME: '/Users/Åse ',
    TMPDIR: '/tmp/folder ',
  })
  assert.equal(serverEnv({BARKPARK_DATASET: ' \t '}, 'fixture', '/bin').BARKPARK_DATASET, ' \t ')
})

test('the server defaults the Barkpark origin when it is unset or empty', () => {
  assert.equal(serverEnv({}, 'fixture', '/bin').BARKPARK_URL, 'https://guerrilla.barkpark.cloud')
  assert.equal(serverEnv({BARKPARK_URL: ''}, 'fixture', '/bin').BARKPARK_URL, 'https://guerrilla.barkpark.cloud')
})

test('the server rejects a whitespace-only Barkpark origin', () => {
  const env = serverEnv({BARKPARK_URL: '   '}, 'fixture', '/bin')
  assert.throws(() => barkparkConfig(env), /server origin/)
})
