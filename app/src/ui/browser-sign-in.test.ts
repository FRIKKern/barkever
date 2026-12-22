import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {BrowserStep, Started} from '../server/session.ts'
import type {Browser} from './BrowserSignIn.tsx'

const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {SignInCard} = await import('./SignInCard.tsx')
await unregister()

const STARTED: Started = {state: 'started', flow: 'flow-1', code: 'ABCD-EFGH', url: 'https://sign-in.example/device?code=ABCD-EFGH', every: 5}

type Left = {ended?: boolean; unsaved?: () => Promise<boolean | null>}

function mount(t: TestContext, props: Left = {}) {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const root = createRoot(host as unknown as Element)
  const starts: ((s: Started) => void)[] = []
  const opened: string[] = []
  const cancelled: string[] = []
  const polls: ((s: BrowserStep) => void)[] = []
  const browser: Browser = {
    start: () => new Promise((done) => starts.push(done)),
    poll: () => new Promise((done) => polls.push(done)),
    cancel: async (flow) => (cancelled.push(flow), {state: 'stopped', why: 'cancelled', message: 'Sign-in cancelled.'}),
    open: (url) => void opened.push(url),
  }
  t.after(() => act(async () => root.unmount()))
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name) as unknown as HTMLButtonElement | undefined
  return {
    starts,
    opened: () => opened.join(' '),
    cancelled: () => cancelled.join(' '),
    show: (now: Left = props) => act(() => root.render(createElement(SignInCard, {send: async () => ({ok: true as const}), onIn() {}, browser, ...now}))),
    press: (name: string) => act(() => button(name)!.click()),
    has: (name: string) => button(name) !== undefined,
    heading: () => document.querySelector('h1')?.textContent ?? '',
    emailForm: () => document.querySelector('input[name=password]') !== null,
    answer: (s: Started) => act(async () => starts.at(-1)!(s)),
    polled: async (s: BrowserStep) => {
      await act(async () => t.mock.timers.tick(5000))
      assert.equal(polls.length, 1)
      await act(async () => polls.pop()!(s))
    },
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

test('without access you see whom to ask, how to use another account, and a way to sign in again', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const v = mount(t)
  await v.show()
  await v.press('Sign in with Barkpark')
  await v.answer(STARTED)
  assert.equal(v.heading(), 'Approve in your browser')
  const message = 'ada@example.test doesn’t have access to the Barkever workspace on box.invalid. Ask whoever runs it to invite ada@example.test, then sign in again.'
  await v.polled({state: 'stopped', why: 'no-access', message, accountPage: 'https://sign-in.example/'})
  assert.equal(v.heading(), 'Sign in')
  assert.equal(document.querySelector('[role=alert]')?.textContent, message)
  assert.match(document.body.textContent ?? '', /To use another account, log out of Barkpark in your browser first/)
  await v.press('Open Barkpark in your browser')
  assert.equal(v.opened(), `${STARTED.url} https://sign-in.example/`)
  assert.equal(v.has('Use email and password'), true)
  await v.press('Sign in again')
  await v.answer(STARTED)
  assert.equal(v.heading(), 'Approve in your browser')
  assert.equal(v.opened(), `${STARTED.url} https://sign-in.example/ ${STARTED.url}`)
})

test('other failures offer Try again and say nothing about another account', async (t) => {
  const v = mount(t)
  await v.show()
  await v.press('Sign in with Barkpark')
  await v.answer({state: 'stopped', why: 'expired', message: 'The code expired before it was approved. Try again for a new one.'})
  assert.equal(v.has('Try again'), true)
  assert.equal(v.has('Open Barkpark in your browser'), false)
  assert.doesNotMatch(document.body.textContent ?? '', /another account/)
})

const UNSAVED = 'You have changes on this device that aren’t saved to Barkpark yet. Sign in with the same account to save them.'
const unsavedNote = () => document.querySelector('[data-testid=sign-in-unsaved]')?.textContent

test('an ended sign-in with changes left on the device says so on both cards and while you approve', async (t) => {
  const v = mount(t, {ended: true, unsaved: async () => true})
  await v.show()
  await act(async () => undefined)
  assert.match(document.body.textContent ?? '', /Your sign-in has ended/)
  assert.equal(unsavedNote(), UNSAVED)
  await v.press('Use email and password')
  assert.equal(unsavedNote(), UNSAVED)
  await v.press('Back')
  await v.press('Sign in with Barkpark')
  await v.answer(STARTED)
  assert.equal(v.heading(), 'Approve in your browser')
  assert.equal(unsavedNote(), UNSAVED)
})

test('changes left on the device are mentioned even when nothing remembers that a sign-in ended', async (t) => {
  const v = mount(t, {ended: false, unsaved: async () => true})
  await v.show()
  await act(async () => undefined)
  assert.equal(unsavedNote(), UNSAVED)
  assert.doesNotMatch(document.body.textContent ?? '', /Your sign-in has ended/)
})

test('the unsaved note goes away while the device is looked at again, and stays away when nothing waits', async (t) => {
  const v = mount(t, {ended: true, unsaved: async () => true})
  await v.show()
  await act(async () => undefined)
  assert.equal(unsavedNote(), UNSAVED)
  let answer!: (yes: boolean) => void
  await v.show({ended: false, unsaved: () => new Promise((done) => (answer = done))})
  assert.equal(unsavedNote(), undefined)
  await act(async () => answer(false))
  assert.equal(unsavedNote(), undefined)
})

test('no unsaved note when nothing waits', async (t) => {
  const v = mount(t, {ended: true, unsaved: async () => false})
  await v.show()
  await act(async () => undefined)
  assert.equal(unsavedNote(), undefined)
})

const UNSURE = 'Barkever couldn’t check whether this device has changes that aren’t saved to Barkpark yet. If it does, sign in with the same account to save them.'

for (const [name, unsaved] of [['the check knows nothing', async () => null], ['the check fails', () => Promise.reject(new Error('disk'))]] as const) {
  test(`when ${name}, the card says so and signing in goes on`, async (t) => {
    const v = mount(t, {unsaved})
    await v.show()
    await act(async () => undefined)
    assert.equal(unsavedNote(), UNSURE)
    await v.press('Use email and password')
    assert.equal(unsavedNote(), UNSURE)
    await v.press('Back')
    await v.press('Sign in with Barkpark')
    await v.answer(STARTED)
    assert.equal(v.heading(), 'Approve in your browser')
  })
}

test('a check that never answers does not hold up signing in', async (t) => {
  const v = mount(t, {unsaved: () => new Promise(() => undefined)})
  await v.show()
  await v.press('Sign in with Barkpark')
  await v.answer(STARTED)
  assert.equal(v.opened(), STARTED.url)
})
