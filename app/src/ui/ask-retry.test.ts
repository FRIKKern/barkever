import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {act, createElement} from 'react'
import {Window, type HTMLButtonElement, type HTMLInputElement} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {AskReply} from '../lib/ask.ts'
import {indexLinks} from '../lib/links.ts'
import type {Note} from '../lib/model.ts'
import {shelve} from '../lib/notebooks.ts'
import type {World} from './world.ts'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
Object.assign(dom.HTMLElement.prototype, {scrollIntoView() {}})
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const unregister = register()
const {AskPanel} = await import('./Ask.tsx')
await unregister()

const note = (title: string): Note => ({
  id: title, title, notebook: null, tags: [], blocks: [], links: [], updatedAt: '2026-10-01', rev: '', conflicts: [], gen: 0,
})
const lib = {notes: ['Carousel sketch', 'Harbor'].map(note), notebooks: [], trash: []}
const w: World = {
  lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {recents: [], shortcuts: []},
  tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: [],
}
const answer: AskReply = {
  found: true, answer: 'The carousel sketch [1].', citations: [{id: 'Carousel sketch', quote: 'Carousel sketch'}],
  provider: 'claude', model: 'fake-sonnet', tokens: 10, costUsd: 0.001, read: 1,
}

async function openAsk(t: TestContext, replies: (() => Promise<AskReply>)[]) {
  const questions: string[] = []
  Object.assign(globalThis, {
    barkever: {setAi: async () => {}, edit: async () => ({error: 'unused'}), ask: (req: {question: string}) => (questions.push(req.question), replies.shift()!())},
  })
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']}), isServer: false})
  const root = createRoot(document.body as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    delete (globalThis as {barkever?: unknown}).barkever
  })
  await act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(AskPanel, {w, s: {}})})))
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Ask about your notes"]')!
  const ask = async (question: string) => {
    Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')!.set!.call(input, question)
    await act(() => void input.dispatchEvent(new dom.Event('input', {bubbles: true})))
    await act(() => void document.querySelector('.ask-in form')!.dispatchEvent(new dom.Event('submit', {bubbles: true, cancelable: true})))
  }
  const retry = () => document.querySelector<HTMLButtonElement>('[data-testid="ask-retry"]')
  return {input, ask, retry, questions}
}

const failures: [string, () => Promise<AskReply>][] = [
  ['Ask says it failed', async () => ({error: 'claude gave no answer in 90 s'})],
  ['the Mac app goes away', async () => Promise.reject(new Error('the Mac app went away'))],
]

for (const [why, fail] of failures)
  test(`when ${why}, Try again asks the same question again, keeps focus in Ask, and says the answer`, async (t) => {
    const {input, ask, retry, questions} = await openAsk(t, [fail, async () => answer])
    await ask('carousel sketch')
    assert.equal(document.querySelectorAll('[data-testid="ask-error"]').length, 1)
    const again = retry()
    assert.ok(again, 'a failed Ask offers Try again')
    assert.equal(again.textContent, 'Try again')
    assert.equal(again.getAttribute('type'), 'button')
    const live = again.closest('[aria-live="polite"]')
    assert.ok(live?.querySelector('[data-testid="ask-error"]'), 'the failure is said where screen readers hear it')

    again.focus()
    await act(() => again.click())
    assert.deepEqual(questions, ['carousel sketch', 'carousel sketch'])
    assert.equal(document.querySelectorAll('[data-testid="ask-error"]').length, 0)
    assert.equal(retry(), null)
    assert.equal(document.querySelectorAll('.q').length, 1, 'Try again reuses the turn instead of adding one')
    assert.ok(document.activeElement === input, 'focus lands in the Ask field, not on the page')
    const said = document.querySelector('[data-testid="ask-answer"]')
    assert.ok(said?.closest('[aria-live="polite"]'), 'the answer is said where screen readers hear it')
  })

test('a question asked after a failure keeps the failed one with its own Try again', async (t) => {
  const {ask, retry, questions} = await openAsk(t, [async () => ({error: 'boom'}), async () => answer, async () => answer])
  await ask('carousel sketch')
  await ask('carousel')
  assert.equal(document.querySelectorAll('.q').length, 2)
  assert.equal(document.querySelectorAll('[data-testid="ask-answer"]').length, 1)
  const again = retry()
  assert.ok(again)
  await act(() => again.click())
  assert.deepEqual(questions, ['carousel sketch', 'carousel', 'carousel sketch'])
  assert.equal(document.querySelectorAll('[data-testid="ask-answer"]').length, 2)
  assert.equal(document.querySelectorAll('.q').length, 2)
})
