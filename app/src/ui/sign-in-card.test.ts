import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const app = fileURLToPath(new URL('../..', import.meta.url))
const render = (props = '') => `
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {SignInCard} from './src/ui/SignInCard.tsx'
process.stdout.write(renderToStaticMarkup(createElement(SignInCard, {send: async () => ({ok: true}), onIn() {}${props}})))
`
const served = (props?: string) => execFileSync('node_modules/.bin/tsx', ['--eval', render(props)], {cwd: app, encoding: 'utf8', timeout: 60_000})

test('the sign-in page as served, before scripts run, posts its form and keeps Sign in shut', () => {
  const html = served()
  const form = html.match(/<form[^>]*>/)?.[0] ?? ''
  assert.match(form, /method="post"/)
  assert.doesNotMatch(form, /action=/)
  assert.match(html, /<input[^>]*name="password"/)
  assert.match(html.match(/<button[^>]*>/)?.[0] ?? '', /disabled/)
})

test('the Mac sign-in page leads with Sign in with Barkpark and keeps email and password one click away', () => {
  const html = served(', browser: {start() {}, poll() {}, cancel() {}, open() {}}')
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  assert.deepEqual(buttons, ['Sign in with Barkpark', 'Use email and password'])
  for (const button of html.match(/<button[^>]*>/g) ?? []) assert.match(button, /disabled/)
  assert.doesNotMatch(html, /name="password"/)
})

test('a sign-in that ended is explained on both cards, and a first visit is not', () => {
  const words = 'Your sign-in has ended. Sign in again.'
  const mac = ', browser: {start() {}, poll() {}, cancel() {}, open() {}}'
  for (const props of ['', mac]) {
    assert.ok(served(`${props}, ended: true`).includes(words))
    assert.equal(served(`${props}, ended: false`).includes(words), false)
  }
})
