import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Block, Conflict, Note} from '../lib/model.ts'
import {indexLinks} from '../lib/links.ts'
import {shelve} from '../lib/notebooks.ts'
import {when} from '../lib/when.ts'
import type {World} from './world.ts'

class Quiet extends BroadcastChannel {
  constructor(name: string) {
    super(name)
    ;(this as unknown as {unref(): void}).unref()
  }
}
const window = new Window({settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
Object.assign(globalThis, {window, document: window.document, localStorage: window.localStorage, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true, BroadcastChannel: Quiet})
const unregister = register()
const {createRoot} = await import('react-dom/client')
const {ConflictView, apart, differs} = await import('./ConflictView.tsx')
const {nameReplica} = await import('../replica/db.ts')
await unregister()
nameReplica('barkever-conflict-words-test')
const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})

const AT = '2026-12-01T09:30:00Z'
const EARLIER = '2026-12-01T08:15:00Z'
const DAY_BEFORE = '2026-11-30T09:30:00Z'
const para = (id: string, text: string): Block => ({id, type: 'paragraph', text})
const copy = (key: string, by: string, at: string, words: string, clash: string[]): Conflict => ({_key: key, by, at, title: words, tags: ['old'], body: {blocks: [para('b1', words), para('b2', 'Same.'), para('b3', words)]}, clash})
const note = (conflicts: Conflict[]): Note => ({id: 'n1', title: 'Mine', notebook: null, tags: [], blocks: [para('b1', 'Mine.'), para('b2', 'Same.'), para('b3', 'Mine too.')], links: [], updatedAt: AT, rev: 'r', conflicts, gen: 0})
const lib = {notes: [], notebooks: []}
const w = {lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World

async function start(t: {after: (fn: () => Promise<void>) => void}, conflicts: Conflict[]) {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const root = createRoot(host as unknown as Element)
  const writes: ((ok: boolean | undefined) => void)[] = []
  const show = (list: Conflict[]) =>
    act(() =>
      root.render(
        createElement(RouterContextProvider, {
          router,
          children: createElement(ConflictView, {note: note(list), w, s: {}, onKeep: () => {}, onGone: () => {}, act: () => new Promise<boolean | undefined>((done) => writes.push(done))}),
        }),
      ),
    )
  t.after(() => act(async () => root.unmount()))
  await show(conflicts)
  await act(() => void ((document.querySelector('[data-testid=conflict]') as unknown as HTMLDetailsElement).open = true))
  return {show, writes}
}

const all = (sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as unknown as HTMLElement[]
const named = (el: HTMLElement) =>
  el
    .getAttribute('aria-labelledby')!
    .split(' ')
    .map((id) => document.getElementById(id)!.textContent)
    .join(' ')

test('what differs is said in words, not only by colour', () => {
  const blocks = [para('b1', 'x'), para('b2', 'y'), para('b3', 'z')]
  assert.equal(differs(new Set(['title', 'tags', 'body:b1', 'body:b3']), blocks), 'Differs here: title, tags, 2 places in the text.')
  assert.equal(differs(new Set(['notebook', 'body:b2']), blocks), 'Differs here: notebook, 1 place in the text.')
  assert.equal(differs(new Set(['body:gone']), blocks), '', 'a block this version does not have is not counted')
  assert.equal(differs(new Set(), blocks), '')
})

test('each version says what differs in it, inside its own group, and only the blocks that differ are marked', async (t) => {
  await start(t, [copy('a', 'dev-x', AT, 'From the phone', ['title', 'body:b1']), copy('b', 'dev-y', AT, 'From the laptop', ['tags', 'body:b3'])])
  const said = (testid: string) => all(`[data-testid=${testid}]`).map((col) => all('[data-testid=kb-differs]', col).map((x) => x.textContent))
  assert.deepEqual(said('conflict-mine'), [['Differs here: title, tags, 2 places in the text.']])
  assert.deepEqual(said('conflict-other').sort(), [['Differs here: tags, 1 place in the text.'], ['Differs here: title, 1 place in the text.']])
  for (const col of all('[data-testid=conflict-other]')) assert.equal(all('[data-testid=kb-differs]', col)[0].closest('[role=group]'), col)
  const marked = (testid: string) => all(`[data-testid=${testid}] [data-block-id]`).filter((b) => b.matches('[data-clash]')).map((b) => b.dataset.blockId)
  assert.deepEqual(marked('conflict-mine'), ['b1', 'b3'])
  assert.deepEqual(marked('conflict-other').sort(), ['b1', 'b3'])
})

test('earlier versions say what they are, one or many', async (t) => {
  const latest = copy('a', 'dev-x', AT, 'Phone now', ['title'])
  const v = await start(t, [latest, copy('a0', 'dev-x', EARLIER, 'Phone before', ['title'])])
  assert.deepEqual(all('.kb-earlier > summary').map((s) => s.textContent), ['1 earlier version'])
  await v.show([latest, copy('a0', 'dev-x', EARLIER, 'Phone before', ['title']), copy('a1', 'dev-x', EARLIER, 'Phone first', ['title'])])
  assert.deepEqual(all('.kb-earlier > summary').map((s) => s.textContent), ['2 earlier versions'])
})

test('after Keep, focus lands on the next Keep, and its name says which version it keeps, numbered only while another shares its date', async (t) => {
  const phone = copy('a', 'dev-x', AT, 'From the phone', ['title'])
  const earlier = copy('a0', 'dev-x', EARLIER, 'Phone before', ['title'])
  const v = await start(t, [phone, earlier])
  const keep = all('[data-testid=keep-version]').find((b) => !b.closest('details:not([open])'))!
  assert.equal(when(AT), when(EARLIER), 'both fall on a past day, so both show only the date')
  assert.equal(named(keep), `Keep this Other version · ${when(AT)} · copy 1 of 2`)
  await act(() => (keep.focus(), keep.click()))
  await act(async () => v.writes[0](true))
  await v.show([earlier])
  const on = document.activeElement as unknown as HTMLElement
  assert.equal(on.dataset.testid, 'keep-version')
  assert.equal(named(on), `Keep this Other version · ${when(EARLIER)}`)
  assert.equal(on.getAttribute('aria-describedby'), null, 'the version is in the name, not said twice')
})

test('only labels that collide get a copy number, counted in the order shown', () => {
  assert.deepEqual(apart(['A · 09:30', 'B · 09:30', 'A · 08:15']), ['', '', ''])
  assert.deepEqual(apart(['A · 09:30', 'B · 09:30', 'A · 09:30', 'A · 09:30']), [' · copy 1 of 3', '', ' · copy 2 of 3', ' · copy 3 of 3'])
  assert.deepEqual(apart([]), [])
})

test('two versions with the same time get different names on every Keep, Dismiss and group', async (t) => {
  const latest = copy('a', 'dev-x', AT, 'Phone now', ['title'])
  const earlier = copy('a0', 'dev-x', AT, 'Phone before', ['title'])
  await start(t, [latest, earlier, copy('b', 'dev-y', AT, 'From the laptop', ['tags'])])
  const label = `Other version · ${when(AT)}`
  for (const [kind, word] of [['keep', 'Keep this'], ['dismiss', 'Dismiss']]) {
    const names = all(`[data-testid=${kind}-version]`).map(named)
    assert.deepEqual(names, [`${word} ${label} · copy 1 of 3`, `${word} ${label} · copy 2 of 3`, `${word} ${label} · copy 3 of 3`])
  }
  const groups = all('[data-testid=conflict-other]').map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)
  assert.equal(new Set(groups).size, 3, 'each group is named apart')
  assert.deepEqual(all('[data-testid=conflict-other] .kb-label').map((l) => l.firstChild!.textContent), [label, label, label], 'the shown label stays the same')
})

test('versions with different times keep their names as they were', async (t) => {
  await start(t, [copy('a', 'dev-x', AT, 'From the phone', ['title']), copy('b', 'dev-y', DAY_BEFORE, 'From the laptop', ['tags'])])
  assert.deepEqual(all('[data-testid=keep-version]').map(named), [`Keep this Other version · ${when(AT)}`, `Keep this Other version · ${when(DAY_BEFORE)}`])
  assert.deepEqual(all('[data-testid=dismiss-version]').map(named), [`Dismiss Other version · ${when(AT)}`, `Dismiss Other version · ${when(DAY_BEFORE)}`])
})

test('the highlight bar takes no space: a changed list, code block or title keeps its own padding', async () => {
  const {readFileSync} = await import('node:fs')
  const css = readFileSync(new URL('../styles/conflict.css', import.meta.url), 'utf8')
  const rule = css.split('}').find((r) => r.includes('[data-clash]'))
  assert.ok(rule, 'conflict.css styles [data-clash]')
  assert.match(rule, /box-shadow:\s*inset/, 'the bar is an inset shadow')
  assert.doesNotMatch(rule, /padding/, 'no padding: it would override list, code and title padding (specificity 0,3,0)')
})
