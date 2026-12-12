import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {requestHandler} from '@tanstack/react-start/server'
import {seal, unseal} from './seal.ts'

const SECRET = 'a'.repeat(32)
const data = {email: 'ada@example.com', token: 'fake-session-token', exp: 1}

test('a sealed session opens with its secret and shows nothing of itself', () => {
  const sealed = seal(data, SECRET)
  assert.deepEqual(unseal(sealed, SECRET), data)
  assert.ok(!sealed.includes('fake-session-token') && !sealed.includes('ada@'))
  assert.notEqual(seal(data, SECRET), sealed)
})

test('another secret, one changed byte or a foreign cookie opens to nothing', () => {
  const sealed = seal(data, SECRET)
  assert.equal(unseal(sealed, 'b'.repeat(32)), undefined)
  const [v, iv, body, tag] = sealed.split('.')
  const bytes = Buffer.from(body, 'base64url')
  bytes[0] ^= 1
  assert.equal(unseal([v, iv, bytes.toString('base64url'), tag].join('.'), SECRET), undefined)
  for (const junk of ['', 'v1', 'v2.a.b.c', 'eyJ0b2tlbiI6IngifQ']) assert.equal(unseal(junk, SECRET), undefined)
})

test('a session cookie must use exactly four canonical segments', () => {
  const sealed = seal(data, SECRET)
  const [version, iv, body, tag] = sealed.split('.')
  for (const malformed of [`${sealed}.extra`, `${sealed}.`, `${version}.${iv}=.${body}.${tag}`, `${sealed}!`]) {
    assert.equal(unseal(malformed, SECRET), undefined)
  }
})

test('session secret whitespace is trimmed before fallback and length validation', async (t) => {
  const prior = process.env
  t.after(() => { process.env = prior })
  t.mock.method(console, 'warn', () => {})
  t.mock.method(Date, 'now', () => 1000)
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'node:crypto' && context.parentURL?.includes('/server/session.ts?secret=')) {
        return {url: 'data:text/javascript,export {createHash} from "node:crypto"; export const randomBytes = (size) => Buffer.alloc(size, 7)', shortCircuit: true}
      }
      return next(specifier === './seal' ? './seal.ts' : specifier, context)
    },
  })
  t.after(() => hooks.deregister())

  const generated = Buffer.alloc(32, 7).toString('base64url')
  const cases = {
    empty: {configured: '', expected: generated},
    'short whitespace': {configured: ' \t\n', expected: generated},
    'long whitespace': {configured: ' '.repeat(32), expected: generated},
    'padded secret': {configured: ` ${SECRET}\t`, expected: SECRET},
    'padded undersized secret': {configured: `${SECRET.slice(1)} `, expected: undefined},
  }
  for (const [name, {configured, expected}] of Object.entries(cases)) {
    await t.test(name, async () => {
      process.env = {BARKEVER_SESSION_SECRET: configured}
      const path = `./session.ts?secret=${encodeURIComponent(name)}`
      const {COOKIE, sessionToken} = await import(path) as typeof import('./session.ts')
      const read = requestHandler(() => Response.json(sessionToken() ?? null))
      const request = new Request('https://barkever.invalid', {headers: {cookie: `${COOKIE}=${seal({...data, exp: 2}, expected ?? configured)}`}})
      if (expected === undefined) await assert.rejects(async () => read(request, undefined), /needs 32 or more random characters/)
      else assert.equal(await (await read(request, undefined)).json(), data.token)
    })
  }
})
