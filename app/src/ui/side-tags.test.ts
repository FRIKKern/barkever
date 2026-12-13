import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {readFileSync} from 'node:fs'
import {act, createElement} from 'react'
import {Window, type HTMLButtonElement, type HTMLElement as DomElement} from 'happy-dom'
import {register} from 'tsx/esm/api'

process.env.NODE_ENV = 'test'
const dom = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const {document} = dom
Object.assign(globalThis, {
  window: dom, document, self: dom, CSS: dom.CSS,
  addEventListener: dom.addEventListener.bind(dom), removeEventListener: dom.removeEventListener.bind(dom),
  scrollTo: dom.scrollTo.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const {createRoot} = await import('react-dom/client')
const {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} = await import('@tanstack/react-router')
const unregister = register()
const {SideTags} = await import('./SideTags.tsx')
await unregister()

type Tally = [string, number][]
const TALLY: Tally = ['harbor', 'orchard', 'tide', 'ferry', 'kelp', 'gull', 'pier', 'buoy', 'dune', 'reef'].map((t, i) => [t, 12 - i])
TALLY[9][1] = 1

async function mount(t: TestContext, tags: Tally, tag?: string) {
  const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory({initialEntries: ['/']}), isServer: false})
  const outside = document.createElement('button')
  document.body.appendChild(outside)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host as unknown as HTMLElement)
  t.after(async () => {
    await act(() => root.unmount())
    host.remove()
    outside.remove()
  })
  const draw = (next: Tally) => act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(SideTags, {tags: next, s: {tag}, onPick() {}})})))
  await draw(tags)
  return {draw, outside}
}

const links = () => [...document.querySelectorAll<DomElement>('[data-testid="side-tag"]')]
const link = (tag: string) => links().find((a) => a.textContent === `#${tag}`)!
const more = () => document.querySelector<HTMLButtonElement>('[data-testid="side-tags-more"]')!
const press = async (el: DomElement, repeat: boolean) => {
  const e = new dom.KeyboardEvent('keydown', {key: 'Enter', repeat, bubbles: true, cancelable: true})
  await act(() => void el.dispatchEvent(e))
  return e.defaultPrevented
}

test('the open tag is the current page to a screen reader, and every tag says how many notes it has', async (t) => {
  await mount(t, TALLY, 'TIDE')
  const group = document.querySelector('[role="group"]')!
  assert.equal(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent, 'Tags')
  assert.deepEqual(links().filter((a) => a.getAttribute('aria-current')).map((a) => [a.textContent, a.getAttribute('aria-current')]), [['#tide', 'page']])
  assert.equal(link('harbor').getAttribute('aria-label'), '#harbor, 12 notes')
  assert.ok(link('harbor').getAttribute('aria-label')!.startsWith(link('harbor').textContent!))
})

test('a tag beyond the top eight says one note, not one notes', async (t) => {
  await mount(t, TALLY, 'reef')
  assert.equal(link('reef').getAttribute('aria-label'), '#reef, 1 note')
  assert.equal(link('reef').getAttribute('aria-current'), 'page')
})

test('+2 more moves focus to the first tag it reveals; Fewer keeps focus on itself', async (t) => {
  await mount(t, TALLY)
  assert.equal(links().length, 8)
  assert.equal(more().textContent, '+2 more')
  more().focus()
  await act(() => void more().click())
  assert.equal(links().length, 10)
  assert.ok(document.activeElement === link('dune'), `focus is on ${document.activeElement?.textContent}`)
  more().focus()
  await act(() => void more().click())
  assert.equal(links().length, 8)
  assert.ok(document.activeElement === more())
})

test('holding Enter on a tag or on +2 more acts once, not again on every repeat', async (t) => {
  await mount(t, TALLY)
  assert.equal(await press(more(), false), false)
  assert.equal(await press(more(), true), true)
  assert.equal(await press(link('harbor'), true), true)
})

test('when the focused tag disappears, focus moves to the tag now in its place', async (t) => {
  const {draw} = await mount(t, TALLY)
  link('tide').focus()
  await draw(TALLY.filter(([tag]) => tag !== 'tide'))
  assert.ok(!links().some((a) => a.textContent === '#tide'))
  assert.ok(document.activeElement === link('ferry'), `focus is on ${document.activeElement?.tagName} ${document.activeElement?.textContent}`)
})

test('when the last tag disappears while focused, focus moves to the tag before it', async (t) => {
  const {draw} = await mount(t, TALLY.slice(0, 9))
  await act(() => void more().click())
  link('dune').focus()
  await draw(TALLY.slice(0, 8))
  assert.ok(document.activeElement === link('buoy'), `focus is on ${document.activeElement?.tagName} ${document.activeElement?.textContent}`)
})

test('the tag that takes focus after a tag disappears shows a focus ring until focus or the pointer leaves it', async (t) => {
  const {draw, outside} = await mount(t, TALLY)
  link('tide').focus()
  await draw(TALLY.filter(([tag]) => tag !== 'tide'))
  assert.ok(document.activeElement === link('ferry'))
  assert.ok(link('ferry').hasAttribute('data-focus-ring'), 'ferry is not marked for a focus ring')
  assert.deepEqual(links().filter((a) => a.hasAttribute('data-focus-ring')).map((a) => a.textContent), ['#ferry'])
  outside.focus()
  assert.ok(!link('ferry').hasAttribute('data-focus-ring'), 'the ring mark stays after focus left')
  link('kelp').focus()
  await draw(TALLY.filter(([tag]) => tag !== 'tide' && tag !== 'kelp'))
  assert.ok(link('gull').hasAttribute('data-focus-ring'))
  await act(() => void link('gull').dispatchEvent(new dom.PointerEvent('pointerdown', {bubbles: true})))
  assert.ok(!link('gull').hasAttribute('data-focus-ring'), 'the ring mark stays after a pointer press')
})

test('a mouse click on +2 more moves focus without forcing a ring', async (t) => {
  await mount(t, TALLY)
  more().focus()
  await act(() => void more().click())
  assert.ok(document.activeElement === link('dune'))
  assert.ok(!link('dune').hasAttribute('data-focus-ring'))
})

test('base.css rings an element the app marked for a focus ring, the same as :focus-visible', () => {
  const css = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8')
  const rule = css.match(/(^|\n)([^{}\n]*\[data-focus-ring\]:focus[^{}]*)\{([^}]*)\}/)
  assert.ok(rule, 'no [data-focus-ring]:focus rule in base.css')
  assert.match(rule[2], /(^|,\s*):focus-visible\b/)
  assert.match(rule[3], /outline:\s*2px solid var\(--c-accent\)/)
})

test('a tag you left does not pull focus back when it later disappears', async (t) => {
  const {draw, outside} = await mount(t, TALLY)
  link('tide').focus()
  outside.focus()
  outside.blur()
  await act(() => new Promise<void>((done) => queueMicrotask(done)))
  await draw(TALLY.filter(([tag]) => tag !== 'tide'))
  assert.ok(!document.querySelector('.tags')!.contains(document.activeElement))
})

test('the open tag is set apart by an accent ring, not only by a ground 1.01:1 from the other tags', () => {
  const css = readFileSync(new URL('../styles/sidebar.css', import.meta.url), 'utf8')
  const rule = css.match(/\.tags a\.on\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(rule, /box-shadow:\s*inset 0 0 0 1px var\(--c-accent\)/)
})
