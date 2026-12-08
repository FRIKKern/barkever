import {test} from 'node:test'
import assert from 'node:assert/strict'
import {returnPath} from './return-path.ts'

test('a path on this app is kept, search and all', () => {
  for (const p of ['/', '/?n=fx-note-01', '/?nb=fx-nb-projects&n=fx-note-00', '/notes//archive', '/notes/sign-in', `/?q=${'a'.repeat(2044)}`]) assert.equal(returnPath(p), p)
})

test('anything that could leave the app, or loop back to sign-in, goes home', () => {
  const bad = [undefined, 42, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/%2F%2Fevil.example', '/%5Cevil.example', '/a b', '/\u0000x', '/?q=a\u007f', '/notes/..//archive', '/sign-in?redirect=%2F', '/sign-out', `/?q=${'a'.repeat(2045)}`]
  for (const p of bad) assert.equal(returnPath(p), '/', String(p))
})

test('auth routes are rejected after pathname normalization and decoding', () => {
  for (const p of ['/notes/../sign-in', '/%73ign-in', '/signin/../SIGN-OUT/', '/%2573ign-in', '/%2fexample.test', '/%zz']) assert.equal(returnPath(p), '/', p)
})

test('encoded query and fragment values survive a return from sign-in', () => {
  for (const p of ['/?q=100%25', '/?q=%5C#x%25', '/?q=%2Fsign-in', '/notes%20here?n=fx-1']) assert.equal(returnPath(p), p)
})
