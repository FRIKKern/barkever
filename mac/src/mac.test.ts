import {strict as assert} from 'node:assert'
import fs, {mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync} from 'node:fs'
import {registerHooks, syncBuiltinESMExports} from 'node:module'
import {join} from 'node:path'
import {before, test} from 'node:test'
import type {CookiesSetDetails, HeadersReceivedResponse, MenuItemConstructorOptions} from 'electron'
import {barkparkConfig} from '../../app/src/server/config.ts'
import {seal, unseal} from '../../app/src/server/seal.ts'
import {installPort, savedPort} from './port.ts'
import {serverEnv} from './server-env.ts'
import {childEnv} from './ai/provider.ts'
import {memoryOnly} from './session-cookie.ts'
import {mergePath, pathFromShell} from './shell-path.ts'
import {testDir} from './ai/fakes.ts'
import {openVault, type Box} from './vault.ts'

const dir = () => testDir('barkever-mac-test-')
const box: Box = {encryptString: (s) => Buffer.from(s, 'utf8').reverse(), decryptString: (b) => Buffer.from(b).reverse().toString('utf8')}

type Received = (details: {responseHeaders?: Record<string, string[]>}, reply: (res: HeadersReceivedResponse) => void) => void
export const session = {defaultSession: {
  cookies: {set: async (_details: CookiesSetDetails) => {}, remove: async (_url: string, _name: string) => {}},
  webRequest: {onHeadersReceived: (_filter: {urls: string[]}, _receive: Received) => {}},
}}
export const Menu = {
  buildFromTemplate: (items: MenuItemConstructorOptions[]) => items,
  setApplicationMenu: (_items: MenuItemConstructorOptions[]) => {},
}
export const BrowserWindow = {}
let keepSession: typeof import('./keep-session.ts').keepSession
let installMenu: typeof import('./menu.ts').installMenu

before(async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron') return {url: import.meta.url, shortCircuit: true}
      return next(specifier, context)
    },
  })
  try {
    keepSession = (await import('./keep-session.ts')).keepSession
    installMenu = (await import('./menu.ts')).installMenu
  } finally {
    hooks.deregister()
  }
})

test('a sign-in cookie loses its lifetime so it never reaches disk; other cookies pass', () => {
  const kept = memoryOnly('bk_session=v1.abc.def.ghi; Max-Age=2592000; Path=/; Expires=Fri, 27 Nov 2026 04:00:00 GMT; HttpOnly; Secure; SameSite=Lax', Date.parse('Thu, 26 Nov 2026 04:00:00 GMT'))
  assert.deepEqual(kept, {header: 'bk_session=v1.abc.def.ghi; Path=/; HttpOnly; Secure; SameSite=Lax', session: 'v1.abc.def.ghi'})
  assert.equal(memoryOnly('theme=dark; Max-Age=60'), undefined)
})

test('a deleting cookie clears the kept session and forces immediate expiry', () => {
  for (const h of ['bk_session=; Max-Age=0; Path=/', 'bk_session=x; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'bk_session=x; max-age=-1'])
    assert.deepEqual(memoryOnly(h), {header: h.includes('Path=') ? 'bk_session=; Path=/; Max-Age=0' : 'bk_session=; Max-Age=0', session: null})
})

test('empty cookie attributes are dropped from sign-in and deletion headers', () => {
  assert.deepEqual(memoryOnly('bk_session=x; Path=/; '), {header: 'bk_session=x; Path=/', session: 'x'})
  assert.deepEqual(memoryOnly('bk_session=; ; Path=/;;'), {header: 'bk_session=; Path=/; Max-Age=0', session: null})
})

test('cookie expiry follows Chromium precedence for duplicate and malformed attributes', () => {
  const now = Date.UTC(2026, 10, 26)
  const expired = 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  for (const age of ['Max-Age = 060', 'Max-Age=0; max-age=60']) {
    const h = 'bk_session = cookie; ' + expired + '; ' + age + '; Path=/'
    assert.deepEqual(memoryOnly(h, now), {header: 'bk_session=cookie; Path=/', session: 'cookie'})
  }
  const future = 'Expires=Fri, 27 Nov 2026 04:00:00 GMT'
  assert.deepEqual(memoryOnly('bk_session=cookie; Max-Age=60; Max-Age=0; ' + future, now), {header: 'bk_session=; Max-Age=0', session: null})
  assert.deepEqual(memoryOnly('bk_session=cookie; Max-Age=60; MAX-AGE=0oops; ' + expired, now), {header: 'bk_session=; Max-Age=0', session: null})
  assert.deepEqual(memoryOnly('bk_session=cookie; Max-Age=0; MAX-AGE=0oops; ' + future, now), {header: 'bk_session=cookie', session: 'cookie'})
  assert.deepEqual(memoryOnly('bk_session=; Max-Age=60; Path=/'), {header: 'bk_session=; Path=/; Max-Age=0', session: null})
})

test('startup restores a session cookie or removes a stale jar cookie when the vault is signed out', async (t) => {
  const origin = 'http://127.0.0.1:61745'
  const vault = openVault(join(dir(), 'vault.bin'), box)
  const {cookies, webRequest} = session.defaultSession
  const set = t.mock.method(cookies, 'set')
  const remove = t.mock.method(cookies, 'remove')
  const register = t.mock.method(webRequest, 'onHeadersReceived')
  await keepSession(origin, vault)
  assert.deepEqual(remove.mock.calls.map((call) => call.arguments), [[origin, 'bk_session']])
  assert.equal(set.mock.callCount(), 0)
  assert.deepEqual(register.mock.calls[0]?.arguments[0], {urls: [origin + '/*']})
  vault.keep('sealed-cookie')
  await keepSession(origin, vault)
  assert.equal(remove.mock.callCount(), 1)
  assert.deepEqual(set.mock.calls.map((call) => call.arguments), [[{
    url: origin, name: 'bk_session', value: 'sealed-cookie', path: '/', httpOnly: true, secure: true, sameSite: 'lax',
  }]])
  set.mock.mockImplementation(async () => { throw new Error('cookie jar unavailable') })
  await assert.rejects(keepSession(origin, vault), /cookie jar unavailable/)
  assert.equal(register.mock.callCount(), 2)
  assert.equal(vault.session(), 'sealed-cookie')
})

test('cookie interception commits the last session change and replies even if vault persistence fails', async (t) => {
  const vault = openVault(join(dir(), 'vault.bin'), box)
  vault.keep('old')
  const keep = t.mock.method(vault, 'keep')
  const register = t.mock.method(session.defaultSession.webRequest, 'onHeadersReceived')
  const report = t.mock.method(console, 'error', () => {})
  await keepSession('http://127.0.0.1:61745', vault)
  const receive = register.mock.calls[0]!.arguments[1]
  const reply = t.mock.fn((_res: HeadersReceivedResponse) => {})
  const deletion = 'bk_session=; Path=/; Max-Age=0'
  receive({responseHeaders: {'sEt-CoOkIe': ['theme=dark; Max-Age=60', 'bk_session=next; Max-Age=60; Path=/', deletion]}}, reply)
  assert.deepEqual(keep.mock.calls.map((call) => call.arguments), [[null]])
  assert.equal(vault.session(), undefined)
  assert.deepEqual(reply.mock.calls.map((call) => call.arguments[0]), [{
    responseHeaders: {'sEt-CoOkIe': ['theme=dark; Max-Age=60', 'bk_session=next; Path=/', deletion]},
  }])
  keep.mock.mockImplementation(() => { throw new Error('storage full') })
  receive({responseHeaders: {'Set-Cookie': ['bk_session=uncommitted; Max-Age=60']}}, reply)
  assert.equal(reply.mock.callCount(), 2)
  assert.deepEqual(reply.mock.calls[1]!.arguments[0], {cancel: true})
  assert.equal(report.mock.callCount(), 1)
})

test('a browser sign-in lands only in the safeStorage vault and comes back on the next launch', async (t) => {
  const origin = 'http://127.0.0.1:61745'
  const token = 'bpapp_fixture-app-token-0002'
  const file = join(dir(), 'vault.bin')
  const sealedBy = t.mock.fn((plain: string) => Buffer.from(plain, 'utf8').reverse())
  const safeStorage: Box = {encryptString: sealedBy, decryptString: box.decryptString}
  const vault = openVault(file, safeStorage)
  const cookie = seal({email: 'ada@example.test', token, exp: 4102444800, kind: 'app'}, vault.secret)
  const register = t.mock.method(session.defaultSession.webRequest, 'onHeadersReceived')
  await keepSession(origin, vault)
  const reply = t.mock.fn((_res: HeadersReceivedResponse) => {})
  register.mock.calls[0]!.arguments[1]({responseHeaders: {'set-cookie': [`bk_session=${cookie}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`]}}, reply)
  assert.deepEqual(reply.mock.calls[0]!.arguments[0], {responseHeaders: {'set-cookie': [`bk_session=${cookie}; Path=/; HttpOnly; SameSite=Lax`]}})
  assert.ok(sealedBy.mock.calls.some((call) => call.arguments[0].includes(cookie)), 'the session went through safeStorage')
  const disk = readFileSync(file, 'latin1')
  for (const secret of [token, cookie]) assert.ok(!disk.includes(secret))
  const next = openVault(file, safeStorage)
  assert.equal(unseal<{token: string; kind: string}>(next.session()!, next.secret)?.token, token)
  const set = t.mock.method(session.defaultSession.cookies, 'set')
  await keepSession(origin, next)
  assert.equal(set.mock.calls[0]!.arguments[0].value, cookie)
})

test('the vault makes one secret, keeps it across opens, and holds or drops the session', () => {
  const file = join(dir(), 'vault.bin')
  const first = openVault(file, box)
  assert.ok(first.secret.length >= 32)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  first.keep('sealed-cookie')
  assert.ok(!readFileSync(file, 'utf8').includes('sealed-cookie'))
  const again = openVault(file, box)
  assert.equal(again.secret, first.secret)
  assert.equal(again.session(), 'sealed-cookie')
  again.keep(null)
  assert.equal(openVault(file, box).session(), undefined)
})

test('damaged or unreadable vaults are preserved and a temporarily locked vault can reopen', () => {
  const root = dir()
  const file = join(root, 'vault.bin')
  const sealed = box.encryptString(JSON.stringify({secret: 's'.repeat(43), session: 'sealed-cookie'}))
  for (const damaged of [Buffer.alloc(0), Buffer.from('not sealed'), sealed.subarray(1), box.encryptString(JSON.stringify({secret: 's'.repeat(43), session: 7}))]) {
    writeFileSync(file, damaged)
    assert.throws(() => openVault(file, box), /Could not unlock vault.bin/)
    assert.deepEqual(readFileSync(file), damaged)
  }
  writeFileSync(file, sealed)
  const locked = {...box, decryptString: () => { throw new Error('Keychain locked') }}
  assert.throws(() => openVault(file, locked), /Could not unlock vault.bin/)
  assert.deepEqual(readFileSync(file), sealed)
  assert.equal(openVault(file, box).session(), 'sealed-cookie')
  const unreadable = join(root, 'unreadable', 'vault.bin')
  mkdirSync(unreadable, {recursive: true})
  assert.throws(() => openVault(unreadable, box), /Could not read vault.bin/)
  assert.ok(statSync(unreadable).isDirectory())
  assert.deepEqual(readdirSync(root).sort(), ['unreadable', 'vault.bin'])
})

test('a failed vault rename leaves memory and the last committed bytes intact and can be retried', () => {
  const root = dir()
  const file = join(root, 'vault.bin')
  const vault = openVault(file, box)
  vault.keep('sealed-cookie')
  const sealed = readFileSync(file)
  const saved = join(root, 'saved')
  renameSync(file, saved)
  mkdirSync(file)
  assert.throws(() => vault.keep(null))
  assert.equal(vault.session(), 'sealed-cookie')
  assert.deepEqual(readFileSync(saved), sealed)
  assert.deepEqual(readdirSync(root).sort(), ['saved', 'vault.bin'])
  renameSync(file, join(root, 'obstruction'))
  renameSync(saved, file)
  vault.keep(null)
  assert.equal(openVault(file, box).session(), undefined)
})

test('failed vault cleanup preserves the original write, rename, or link error', (t) => {
  const root = dir()
  const vault = openVault(join(root, 'vault.bin'), box)
  for (const operation of ['writeFileSync', 'renameSync', 'linkSync'] as const) {
    const original = new Error(`${operation} failed`)
    const fail = t.mock.method(fs, operation, () => { throw original })
    const cleanup = t.mock.method(fs, 'unlinkSync', () => { throw Object.assign(new Error('cleanup failed'), {code: 'EIO'}) })
    syncBuiltinESMExports()
    try {
      if (operation === 'linkSync') {
        assert.throws(() => openVault(join(root, 'missing.bin'), box), (error) => error instanceof Error && error.cause === original)
      } else {
        assert.throws(() => vault.keep('next-cookie'), (error) => error === original)
      }
      assert.equal(cleanup.mock.callCount(), 1)
    } finally {
      cleanup.mock.restore()
      fail.mock.restore()
      syncBuiltinESMExports()
    }
  }
})

test('a vault published by another initializer keeps its secret and session', () => {
  const root = dir()
  const file = join(root, 'vault.bin')
  const winner = {secret: 's'.repeat(43), session: 'sealed-cookie'}
  const vault = openVault(file, {...box, encryptString: (value) => {
    writeFileSync(file, box.encryptString(JSON.stringify(winner)), {flag: 'wx', mode: 0o600})
    return box.encryptString(value)
  }})
  assert.equal(vault.secret, winner.secret)
  assert.equal(vault.session(), winner.session)
  assert.deepEqual(readdirSync(root), ['vault.bin'])
})

test('the File menu binds one New Note action to CmdOrCtrl+N', (t) => {
  const menu = t.mock.method(Menu, 'setApplicationMenu')
  installMenu(() => assert.fail('installing the menu should not open a window'), {
    state: {status: 'disabled'},
    check: async () => ({status: 'disabled'}),
    install: () => {},
  })
  const entries = menu.mock.calls[0]!.arguments[0].flatMap((item) => Array.isArray(item.submenu) ? item.submenu : [])
  const shortcuts = entries.filter((item) => item.accelerator === 'CmdOrCtrl+N')
  assert.deepEqual(shortcuts.map(({id, label, click}) => [id, label, typeof click]), [['new-note', 'New Note', 'function']])
})

test('the port is picked once per install and reused after', async () => {
  const file = join(dir(), 'port')
  const port = await installPort(file)
  assert.equal(await installPort(file), port)
  assert.equal(savedPort(file), port)
  writeFileSync(file, 'nonsense')
  assert.equal(savedPort(file), undefined)
})

test('the login shell PATH is read after the marker and merged without repeats', () => {
  assert.equal(pathFromShell('motd banner\n__BARKEVER_PATH__\n/opt/homebrew/bin:/usr/bin\n'), '/opt/homebrew/bin:/usr/bin')
  assert.equal(pathFromShell('no marker printed'), undefined)
  assert.equal(mergePath('/a:/b', undefined, '/b:/c'), '/a:/b:/c')
})

test('the server gets Barkpark defaults, the secret and no tokens', () => {
  const home = dir()
  const env = serverEnv({BARKPARK_TOKEN: 't', BARKPARK_DATASET: 'fixtures', ANTHROPIC_API_KEY: 'k', HOME: home}, 's'.repeat(43), '/usr/bin')
  assert.deepEqual(env, {NODE_ENV: 'production', PATH: '/usr/bin', BARKPARK_URL: 'https://guerrilla.barkpark.cloud', BARKEVER_SESSION_SECRET: 's'.repeat(43), BARKEVER_BROWSER_SIGN_IN: '1', BARKPARK_DATASET: 'fixtures', HOME: home})
})

test('the server keeps its signed-out list in the app’s data folder', () => {
  assert.equal(serverEnv({}, 's'.repeat(43), '/usr/bin', '/fixture/Barkever').BARKEVER_DATA_DIR, '/fixture/Barkever')
})

test('the Mac server keeps the E2E guard and the test target across the process boundary', () => {
  const testTarget = {
    BARKEVER_E2E: '1',
    BARKPARK_URL: 'http://127.0.0.1:8123',
    BARKPARK_WORKSPACE: 'barkever-test',
    BARKPARK_PROJECT: 'default',
    BARKPARK_DATASET: 'e2e-20261207000000-111',
  }
  const env = serverEnv({...testTarget, BARKEVER_E2E_BARKPARK_TOKEN: 'fixture-credential'}, 's'.repeat(43), '/usr/bin')
  assert.deepEqual(env, {NODE_ENV: 'production', PATH: '/usr/bin', BARKEVER_SESSION_SECRET: 's'.repeat(43), BARKEVER_BROWSER_SIGN_IN: '1', ...testTarget})
})

test('the Mac server refuses to sync with the guerrilla workspace', () => {
  const env = serverEnv({BARKPARK_WORKSPACE: 'guerrilla'}, 's'.repeat(43), '/usr/bin')
  assert.throws(() => barkparkConfig(env), /barkever/)
})

test('the Mac server refuses guerrilla in any case or padding after it trims the target', () => {
  for (const key of ['BARKPARK_WORKSPACE', 'BARKPARK_PROJECT'] as const) {
    for (const value of ['Guerrilla', 'GUERRILLA', ' guerrilla ', '\tguerrilla\n', '  ']) {
      const env = serverEnv({[key]: value}, 's'.repeat(43), '/usr/bin')
      assert.throws(() => barkparkConfig(env), /Set BARKPARK_WORKSPACE to barkever and BARKPARK_PROJECT to default/, `${key}=${JSON.stringify(value)}`)
    }
  }
})

test('bp settings in the Mac app’s environment never reach the server or its AI children', () => {
  const bp = {BP_WORKSPACE: 'guerrilla', BP_PROJECT: 'guerrilla', BP_BOARD: 'guerrilla', BP_TOKEN: 'fixture-bp-credential', BARKPARK_BOARD: 'guerrilla', XDG_CONFIG_HOME: '/fixture/.config'}
  const env = serverEnv({...bp, HOME: '/fixture'}, 's'.repeat(43), '/usr/bin')
  for (const key of Object.keys(bp)) assert.equal(env[key], undefined, key)
  assert.equal(barkparkConfig(env).base, 'https://guerrilla.barkpark.cloud/w/barkever/p/default')
  const child = childEnv({...bp, HOME: '/fixture', USER: 'fixture'}, '/usr/bin')
  for (const key of Object.keys(bp)) assert.equal(child[key], undefined, key)
})
