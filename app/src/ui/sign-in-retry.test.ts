import assert from 'node:assert/strict'
import {after, test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {Window, type HTMLButtonElement, type HTMLFormElement, type HTMLInputElement} from 'happy-dom'
import {register} from 'tsx/esm/api'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/sign-in', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {window: dom, document, self: dom, FormData: dom.FormData, IS_REACT_ACT_ENVIRONMENT: true})
after(() => dom.happyDOM.close())
const {createRoot} = await import('react-dom/client')
const unregister = register()
const {SignInCard} = await import('./SignInCard.tsx')
await unregister()

const setValue = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')!.set!

type Answer = {ok: true} | {ok: false; mfa: boolean; message: string; retry?: boolean}
type Sent = {email: string; password: string; code?: string}

async function card(t: TestContext, answers: (() => Promise<Answer>)[]) {
  const sent: Sent[] = []
  let signedIn = 0
  const send = ({data}: {data: Sent}) => {
    sent.push(data)
    const next = answers.shift()
    assert.ok(next, 'one answer per Sign in')
    return next()
  }
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(() => act(() => root.unmount()))
  await act(() => root.render(createElement(SignInCard, {send, onIn: () => void signedIn++})))
  const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)
  const type = async (name: string, value: string) => {
    const input = field(name)!
    await act(() => {
      setValue.call(input, value)
      input.dispatchEvent(new dom.Event('input', {bubbles: true}))
    })
  }
  const go = () => document.querySelector<HTMLButtonElement>('button.sign-go')!
  const submit = () => act(() => void document.querySelector<HTMLFormElement>('form')!.requestSubmit())
  const alert = () => document.querySelector('[role="alert"]')
  return {sent, field, type, go, submit, alert, signedIn: () => signedIn}
}

const refused = (): Promise<Answer> => Promise.reject(new TypeError('Failed to fetch'))

test('when Barkever’s own server cannot be reached, Sign in says so, comes back, and keeps what you typed', async (t) => {
  const c = await card(t, [refused, async () => ({ok: true})])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  await c.submit()
  assert.equal(c.alert()?.textContent, 'Barkever lost its own connection. Try again.')
  assert.equal(c.go().textContent, 'Sign in', 'not stuck on Signing in…')
  assert.equal(c.go().disabled, false, 'Sign in can be pressed again')
  assert.equal(c.field('email')!.value, 'ada@example.invalid')
  assert.equal(c.field('password')!.value, 'correct horse', 'a lost connection is not a wrong password')

  await c.submit()
  assert.deepEqual(c.sent.map((s) => s.password), ['correct horse', 'correct horse'])
  assert.equal(c.signedIn(), 1)
})

test('a retryable answer at the code step keeps the code field, the code and the password', async (t) => {
  const c = await card(t, [
    async () => ({ok: false, mfa: true, message: 'Enter the code from your authenticator app.'}),
    async () => ({ok: false, mfa: false, retry: true, message: 'Barkpark didn’t answer. Check your connection and try again.'}),
    refused,
  ])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  await c.submit()
  await c.type('code', '123456')
  await c.submit()
  assert.equal(c.alert()?.textContent, 'Barkpark didn’t answer. Check your connection and try again.')
  assert.equal(c.field('code')?.value, '123456')
  assert.equal(c.field('password')!.value, 'correct horse')
  await c.submit()
  assert.equal(c.field('code')?.value, '123456')
  assert.deepEqual(c.sent.at(-1), {email: 'ada@example.invalid', password: 'correct horse', code: '123456'})
})

test('the same failure twice is a new alert, so a screen reader hears it again, and no old alert shows while signing in', async (t) => {
  let answer!: (a: Answer) => void
  const c = await card(t, [refused, () => new Promise<Answer>((resolve) => (answer = resolve))])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  await c.submit()
  const first = c.alert()
  assert.ok(first)
  await c.submit()
  assert.equal(c.alert(), null, 'the old message goes while Sign in is busy')
  assert.equal(c.go().textContent, 'Signing in…')
  await act(() => answer({ok: false, mfa: false, retry: true, message: 'Barkever lost its own connection. Try again.'}))
  assert.ok(c.alert() && c.alert() !== first, 'a fresh role=alert node')
})

test('a wrong password still clears the password and says so', async (t) => {
  const c = await card(t, [async () => ({ok: false, mfa: false, message: 'That email and password don’t match.'})])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'wrong')
  await c.submit()
  assert.equal(c.alert()?.textContent, 'That email and password don’t match.')
  assert.equal(c.field('password')!.value, '')
})

function later() {
  let settle!: (a: Answer) => void
  let fail!: (e: unknown) => void
  const answer = new Promise<Answer>((resolve, reject) => ((settle = resolve), (fail = reject)))
  return {answer: () => answer, settle, fail}
}

test('focus stays on Sign in through a failed attempt, and the busy button reads as unavailable', async (t) => {
  const first = later()
  const c = await card(t, [first.answer])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  c.go().focus()
  await act(() => c.go().click())
  assert.equal(c.go().textContent, 'Signing in…')
  assert.equal(c.go().disabled, false, 'a disabled button drops keyboard focus to the page in Chrome')
  assert.equal(c.go().getAttribute('aria-disabled'), 'true', 'screen readers hear it as unavailable')
  assert.equal(document.activeElement === c.go(), true)
  await act(() => first.fail(new TypeError('Failed to fetch')))
  assert.equal(c.alert()?.textContent, 'Barkever lost its own connection. Try again.')
  assert.equal(document.activeElement === c.go(), true, 'focus is on Sign in after the error')
  assert.equal(c.go().hasAttribute('aria-disabled'), false)
})

test('if you move to the email field while signing in, the error leaves you there', async (t) => {
  const first = later()
  const c = await card(t, [first.answer])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  c.go().focus()
  await act(() => c.go().click())
  c.field('email')!.focus()
  await act(() => first.settle({ok: false, mfa: false, retry: true, message: 'Barkpark didn’t answer. Check your connection and try again.'}))
  assert.equal(c.alert()?.textContent, 'Barkpark didn’t answer. Check your connection and try again.')
  assert.equal(document.activeElement === c.field('email'), true)
})

test('a press or Enter while signing in starts no second attempt', async (t) => {
  const first = later()
  const c = await card(t, [first.answer, refused, refused, refused])
  await c.type('email', 'ada@example.invalid')
  await c.type('password', 'correct horse')
  await act(() => {
    c.go().click()
    c.go().click()
  })
  await act(() => c.go().click())
  await c.submit()
  assert.equal(c.sent.length, 1, 'one attempt at a time')
  await act(() => first.fail(new TypeError('Failed to fetch')))
  await act(() => c.go().click())
  assert.equal(c.sent.length, 2, 'Sign in works again once the attempt ends')
})
