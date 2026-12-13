import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Started} from '../server/session.ts'
import type {Browser} from './BrowserSignIn.tsx'

const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {SignInCard} = await import('./SignInCard.tsx')
await unregister()

const STARTED: Started = {state: 'started', flow: 'flow-1', code: 'ABCD-EFGH', url: 'https://barkpark.example/device?code=ABCD-EFGH', every: 5}

function mount(t: {after: (fn: () => Promise<void>) => void}) {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const root = createRoot(host as unknown as Element)
  const starts: ((s: Started) => void)[] = []
  const opened: string[] = []
  const cancelled: string[] = []
  const browser: Browser = {
    start: () => new Promise((done) => starts.push(done)),
    poll: () => new Promise(() => undefined),
    cancel: async (flow) => (cancelled.push(flow), {state: 'stopped', why: 'cancelled', message: 'Sign-in cancelled.'}),
    open: (url) => void opened.push(url),
  }
  t.after(() => act(async () => root.unmount()))
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name) as unknown as HTMLButtonElement | undefined
  return {
    starts,
    opened: () => opened.join(' '),
    cancelled: () => cancelled.join(' '),
    show: () => act(() => root.render(createElement(SignInCard, {send: async () => ({ok: true as const}), onIn() {}, browser}))),
    press: (name: string) => act(() => button(name)!.click()),
    has: (name: string) => button(name) !== undefined,
    heading: () => document.querySelector('h1')?.textContent ?? '',
    emailForm: () => document.querySelector('input[name=password]') !== null,
    answer: (s: Started) => act(async () => starts.at(-1)!(s)),
  }
}

test('Sign in with Barkpark opens the browser and waits when the person is still there', async (t) => {
  const v = mount(t)
  await v.show()
  await v.press('Sign in with Barkpark')
  assert.equal(v.has('Opening your browser…'), true)
  await v.answer(STARTED)
  assert.equal(v.opened(), STARTED.url)
  assert.equal(v.heading(), 'Approve in your browser')
  assert.equal(v.cancelled(), '')
})

test('choosing email and password while Barkpark is still starting opens no browser and ends the flow it started', async (t) => {
  const v = mount(t)
  await v.show()
  await v.press('Sign in with Barkpark')
  await v.press('Use email and password')
  assert.equal(v.emailForm(), true)
  await v.answer(STARTED)
  assert.equal(v.opened(), '')
  assert.equal(v.cancelled(), 'flow-1')
  assert.equal(v.emailForm(), true)
})

test('going to email and back before Barkpark answers leaves the new choice untouched', async (t) => {
  const v = mount(t)
  await v.show()
  await v.press('Sign in with Barkpark')
  await v.press('Use email and password')
  await v.press('Back')
  assert.equal(v.has('Sign in with Barkpark'), true)
  await v.answer(STARTED)
  assert.equal(v.opened(), '')
  assert.equal(v.cancelled(), 'flow-1')
  assert.equal(v.heading(), 'Sign in')
  assert.equal(v.has('Sign in with Barkpark'), true)
})
