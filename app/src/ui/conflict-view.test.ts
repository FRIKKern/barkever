import assert from 'node:assert/strict'
import {test} from 'node:test'
import {act, createElement} from 'react'
import {createMemoryHistory, createRootRoute, createRouter, RouterContextProvider} from '@tanstack/react-router'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Conflict, Note} from '../lib/model.ts'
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
const {ConflictView, noRepeat} = await import('./ConflictView.tsx')
const {deviceId, nameReplica} = await import('../replica/db.ts')
await unregister()
nameReplica('barkever-conflict-view-test')
const router = createRouter({routeTree: createRootRoute(), history: createMemoryHistory()})

type Resolve = NonNullable<Parameters<typeof ConflictView>[0]['act']>

const AT = '2026-12-01T09:30:00Z'
const copy = (key: string, by: string, words: string): Conflict => ({_key: key, by, at: AT, title: words, body: {blocks: [{id: 'b1', type: 'paragraph', text: words}]}, clash: ['title', 'body:b1']})
const note = (id: string, conflicts: Conflict[]): Note => ({id, title: 'Mine', notebook: null, tags: [], blocks: [{id: 'b1', type: 'paragraph', text: 'Mine.'}], links: [], updatedAt: AT, rev: 'r', conflicts, gen: 0})
const lib = {notes: [], notebooks: []}
const w = {lib, links: indexLinks(lib), shelf: shelve([]), trash: [], prefs: {shortcuts: [], recents: []}, tasks: {columns: [], open: 0, done: 0, lists: 0}, perNotebook: new Map(), tags: []} as unknown as World
const other = `the other version (${when(AT)})`

let notes = 0
function mount(conflicts: Conflict[], id = `n${++notes}`) {
  const host = document.createElement('div')
  const away = document.createElement('textarea')
  document.body.replaceChildren(host, away)
  const root = createRoot(host as unknown as Element)
  const calls: [string, string][] = []
  const writes: ((ok: boolean | undefined) => void)[] = []
  let gone = 0
  let keeps = 0
  let unmounted = false
  const act_: Resolve = (kind, _n, c) => {
    calls.push([kind, c._key])
    return new Promise((done) => writes.push(done))
  }
  const show = (list: Conflict[]) => act(() => root.render(createElement(RouterContextProvider, {router, children: createElement(ConflictView, {note: note(id, list), w, s: {}, onKeep: () => keeps++, onGone: () => gone++, act: act_})})))
  return {
    show, calls, writes, away,
    gone: () => gone,
    keeps: () => keeps,
    open: () => act(() => void ((document.querySelector('[data-testid=conflict]') as unknown as HTMLDetailsElement).open = true)),
    buttons: (kind: string) => [...document.querySelectorAll(`[data-testid=${kind}-version]`)] as unknown as HTMLButtonElement[],
    of: (kind: string, words: string) => [...document.querySelectorAll('[data-testid=conflict-other]')].find((col) => col.textContent!.includes(words))!.querySelector(`[data-testid=${kind}-version]`) as unknown as HTMLButtonElement,
    press: (button: HTMLButtonElement) => act(() => (button.focus(), button.click())),
    said: () => document.querySelector('[data-testid=conflict-said]') as unknown as HTMLElement,
    done: () =>
      act(async () => {
        if (unmounted) return
        unmounted = true
        root.unmount()
      }),
    first: conflicts,
  }
}

const focused = () => {
  const on = document.activeElement as unknown as HTMLElement | null
  if (!on || on === (document.body as unknown)) return 'nothing'
  if (on.tagName === 'TEXTAREA') return 'away'
  const kind = on.dataset.testid?.replace('-version', '') ?? on.tagName
  return `${kind} ${[...document.querySelectorAll(`[data-testid="${on.dataset.testid}"]`)].indexOf(on as never)}`
}

const start = async (t: {after: (fn: () => Promise<void>) => void}, conflicts: Conflict[], id?: string) => {
  const v = mount(conflicts, id)
  t.after(() => v.done())
  await v.show(conflicts)
  await v.open()
  return v
}

test('each Keep and Dismiss is named by the version it acts on, inside a group named by that version', async (t) => {
  const v = await start(t, [copy('a', deviceId(), 'From this device'), copy('b', 'dev-y', 'From the laptop')])
  for (const [kind, word] of [['keep', 'Keep this'], ['dismiss', 'Dismiss']]) {
    const labels = v.buttons(kind).map((button) => {
      const [self, label] = button.getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)!)
      assert.equal(self, button)
      assert.equal(button.closest('[role=group]')!.getAttribute('aria-labelledby'), label.id)
      return `${self.textContent} ${label.textContent}`
    })
    assert.deepEqual(labels.sort(), [`${word} Other version · ${when(AT)}`, `${word} Your version · ${when(AT)}`])
  }
  const mine = document.querySelector('[data-testid=conflict-mine]')!
  assert.equal(mine.getAttribute('role'), 'group')
  assert.equal(document.getElementById(mine.getAttribute('aria-labelledby')!)?.textContent, 'This version')
})

test('Keep this moves focus to the next Keep this and says once what happened, even when a later event says the same words', async (t) => {
  const a = copy('a', 'dev-x', 'From the phone')
  const b = copy('b', 'dev-y', 'From the laptop')
  const c = copy('c', 'dev-z', 'From the tablet')
  const v = await start(t, [a, b])
  await v.press(v.buttons('keep')[0])
  assert.deepEqual(v.calls, [['keep', 'a']])
  assert.equal(v.keeps(), 1)
  assert.equal(v.said().textContent, '')
  await act(async () => v.writes[0](true))
  await v.show([b])
  assert.equal(focused(), 'keep 0')
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
  const first = v.said().firstChild

  await v.show([b, c])
  await v.press(v.of('keep', 'From the tablet'))
  await act(async () => v.writes[1](true))
  await v.show([b])
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
  assert.ok(v.said().firstChild !== first, 'a repeated message is a new text node, so it is read again')
  assert.equal(v.said().children.length, 1)
  assert.equal(focused(), 'keep 0')
})

test('Dismiss keeps focus on a Dismiss button, and the last one hands focus back to the note', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop')])
  await v.press(v.buttons('dismiss')[1])
  await act(async () => v.writes[0](true))
  await v.show([v.first[0]])
  assert.equal(focused(), 'dismiss 0')
  assert.equal(v.said().textContent, `Dismissed ${other}. 2 versions kept.`)

  await v.press(v.buttons('dismiss')[0])
  await act(async () => v.writes[1](true))
  await v.show([])
  assert.equal(document.querySelector('[data-testid=conflict]'), null)
  assert.equal(v.gone(), 1)
  assert.equal(v.said().textContent, `Dismissed ${other}. No other versions left.`)
})

test('a second press while the first is saving writes nothing more', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone')])
  await v.press(v.buttons('keep')[0])
  await v.press(v.buttons('keep')[0])
  await v.press(v.buttons('dismiss')[0])
  assert.deepEqual(v.calls, [['keep', 'a']])
})

test('a failed write says nothing and lets you press again; a copy removed elsewhere afterwards is not announced as yours', async (t) => {
  const a = copy('a', 'dev-x', 'From the phone')
  const b = copy('b', 'dev-y', 'From the laptop')
  const v = await start(t, [a, b])
  await v.press(v.buttons('keep')[0])
  await act(async () => v.writes[0](undefined))
  await v.press(v.buttons('keep')[0])
  assert.deepEqual(v.calls, [['keep', 'a'], ['keep', 'a']])
  await act(async () => v.writes[1](undefined))
  await v.show([b])
  assert.equal(v.said().textContent, '')
})

test('focus the reader moved elsewhere stays there', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop')])
  await v.press(v.buttons('keep')[0])
  v.away.focus()
  await act(async () => v.writes[0](true))
  await v.show([v.first[1]])
  assert.equal(focused(), 'away')
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
})

const elsewhere = `The other version (${when(AT)}) was already resolved elsewhere.`

test('a version another device removed while Keep was saving is not reported as kept', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop')])
  await v.press(v.buttons('keep')[0])
  await v.show([v.first[1]])
  assert.equal(v.said().textContent, '', 'the version left the list, but nobody knows yet whether this Keep did it')
  assert.equal(focused(), 'keep 0', 'focus still keeps your place')
  await act(async () => v.writes[0](false))
  assert.equal(v.said().textContent, `${elsewhere} 2 versions kept.`)
  assert.ok(!v.said().textContent!.includes('Kept'))
})

test('a Dismiss that found the version already gone says so, once, even when the write answers first', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone')])
  await v.press(v.buttons('dismiss')[0])
  await act(async () => v.writes[0](false))
  assert.equal(v.said().textContent, '', 'nothing is said while the version is still on screen')
  await v.show([])
  assert.equal(v.said().textContent, `${elsewhere} No other versions left.`)
  assert.equal(v.gone(), 1)
})

test('a Keep that lands after the version already left the list is said then, with the count on screen now', async (t) => {
  const [a, b, c] = [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop'), copy('c', 'dev-z', 'From the tablet')]
  const v = await start(t, [a, b, c])
  await v.press(v.buttons('keep')[0])
  await v.show([b, c])
  await v.show([b])
  assert.equal(v.said().textContent, '')
  await act(async () => v.writes[0](true))
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`, 'the count is the newest one, not the one when the version left')
})

test('each press is said once: a later change to the list says nothing more', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop')])
  await v.press(v.buttons('keep')[0])
  await act(async () => v.writes[0](true))
  await v.show([v.first[1]])
  const first = v.said().firstChild
  await v.show([])
  assert.ok(v.said().firstChild === first, 'another device removing the last version is not a second Kept')
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
})

test('a failed earlier press does not clear a newer one: no second write, and the newer one is still said', async (t) => {
  const [a, b, c] = [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop'), copy('c', 'dev-z', 'From the tablet')]
  const v = await start(t, [a, b, c])
  await v.press(v.of('keep', 'From the phone'))
  await v.press(v.of('keep', 'From the laptop'))
  await act(async () => v.writes[0](undefined))
  await v.press(v.of('keep', 'From the laptop'))
  assert.deepEqual(v.calls, [['keep', 'a'], ['keep', 'b']])
  await act(async () => v.writes[1](true))
  await v.show([a, c])
  assert.equal(v.said().textContent, `Kept ${other}. 3 versions kept.`)
})

// Answers every write as the replica would: the first write for a version removes it, a later one finds it gone.
const land = async (v: ReturnType<typeof mount>, first: Conflict[]) => {
  const removed = new Set<string>()
  for (const [i, [, key]] of v.calls.entries()) {
    await act(async () => v.writes[i](!removed.has(key)))
    removed.add(key)
  }
  await v.show(first.filter((c) => !removed.has(c._key)))
}

test('Keep A, Keep B, Keep A again while the first is saving says Kept, not resolved elsewhere, and writes A once', async (t) => {
  const [a, b, c] = [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop'), copy('c', 'dev-z', 'From the tablet')]
  const v = await start(t, [a, b, c])
  await v.press(v.of('keep', 'From the phone'))
  await v.press(v.of('keep', 'From the laptop'))
  await v.press(v.of('keep', 'From the phone'))
  await land(v, [a, b, c])
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
  assert.deepEqual(v.calls, [['keep', 'a'], ['keep', 'b']])
})

test('closing and reopening the note while Keep is saving, then pressing Keep again, says Kept once and writes once', async (t) => {
  const [a, b] = [copy('a', 'dev-x', 'From the phone'), copy('b', 'dev-y', 'From the laptop')]
  const before = mount([a, b], 'reopened')
  await before.show([a, b])
  await before.open()
  await before.press(before.of('keep', 'From the phone'))
  await before.done()
  const v = await start(t, [a, b], 'reopened')
  await v.press(v.of('keep', 'From the phone'))
  v.calls.unshift(...before.calls)
  v.writes.unshift(...before.writes)
  await land(v, [a, b])
  assert.equal(v.said().textContent, `Kept ${other}. 2 versions kept.`)
  assert.equal(v.calls.length, 1)
})

test('a write that answers after the note closed moves nothing and says nothing', async (t) => {
  const v = await start(t, [copy('a', 'dev-x', 'From the phone')])
  await v.press(v.buttons('keep')[0])
  v.away.focus()
  await v.done()
  await act(async () => v.writes[0](true))
  assert.equal(focused(), 'away')
  assert.equal(document.querySelector('[data-testid=conflict-said]'), null)
})

test('a held Enter or Space does not act again on the next version that now has focus', () => {
  const press = (key: string, repeat: boolean) => {
    let prevented = false
    noRepeat({key, repeat, preventDefault: () => void (prevented = true)})
    return prevented
  }
  assert.equal(press('Enter', true), true, 'a repeated Enter is swallowed')
  assert.equal(press(' ', true), true, 'a repeated Space is swallowed')
  assert.equal(press('Enter', false), false, 'a fresh Enter still acts')
  assert.equal(press('Tab', true), false, 'other keys pass')
})
