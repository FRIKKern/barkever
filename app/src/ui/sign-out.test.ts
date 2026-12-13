import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createElement} from 'react'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import {SAID, leaver, lossWarning, QUIET_AFTER_MS, SLOW_AFTER_MS, type Leaving} from './sign-out.ts'

const unregister = register({tsconfig: new URL('../../tsconfig.json', import.meta.url).pathname})
const win = new Window({url: 'http://localhost/', settings: {disableCSSFileLoading: true, disableJavaScriptEvaluation: true}})
const globals = {window: win, document: win.document, navigator: win.navigator, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent, BroadcastChannel: class {
  onmessage = null
  postMessage() {}
  close() {}
}, IS_REACT_ACT_ENVIRONMENT: true}
for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
after(() => win.happyDOM.close())

const {act} = await import('react')
const {createRoot} = await import('react-dom/client')
const warn = console.warn
console.warn = () => {}
const {SignOut, wipedNow} = await import('./SignOut.tsx')
const {nameReplica} = await import('../replica/db.ts')
const {markDirty, recorded} = await import('../lib/saver.ts')
console.warn = warn
await unregister()

type Held<T> = {promise: Promise<T>; resolve: (value: T) => void}
const held = <T>(): Held<T> => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return {promise, resolve}
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)))

function fake(over: Partial<Leaving> = {}) {
  const calls = {count: 0, wiped: 0, ask: [] as string[], forget: 0, post: 0, go: 0}
  const timers: {run: () => void; ms: number; off: boolean}[] = []
  let answer = true
  const deps: Leaving = {
    count: () => (calls.count++, Promise.resolve(0)),
    wiped: () => (calls.wiped++, Promise.resolve(false)),
    ask: (q) => (calls.ask.push(q), answer),
    forget: () => (calls.forget++, Promise.resolve()),
    post: () => (calls.post++, Promise.resolve(true)),
    go: () => void calls.go++,
    later: (run, ms) => {
      const t = {run, ms, off: false}
      timers.push(t)
      return () => void (t.off = true)
    },
    ...over,
  }
  const flow = leaver(deps)
  return {
    flow,
    calls,
    answer: (yes: boolean) => void (answer = yes),
    fireTimers: () => timers.filter((t) => !t.off).forEach((t) => ((t.off = true), t.run())),
    pending: () => timers.filter((t) => !t.off).map((t) => t.ms),
    said: () => `count ${calls.count}, wipe reads ${calls.wiped}, asked ${calls.ask.length}, forget ${calls.forget}, post ${calls.post}, go ${calls.go}`,
  }
}

const turn = () => new Promise((r) => setTimeout(r, 0))

// Offline: the wipe runs and lands, the sign-out request does not. Each press reads the wipe
// afresh through a deferred promise, so the test decides what the device looks like at that press.
function offline(over: Partial<Leaving> = {}) {
  const reads: Held<boolean>[] = []
  const posts: Held<boolean>[] = []
  const f = fake({
    count: () => (f.calls.count++, Promise.resolve(f.calls.forget ? null : 2)),
    wiped: () => (f.calls.wiped++, reads[reads.push(held<boolean>()) - 1].promise),
    post: () => (f.calls.post++, posts[posts.push(held<boolean>()) - 1].promise),
    ...over,
  })
  return {...f, reads, posts}
}

test('(a) offline sign-out: the wipe lands, the request fails, and Try again sends only the request: no second question, one more server attempt', async () => {
  const f = offline()
  const first = f.flow.press()
  f.reads[0].resolve(false)
  await turn()
  assert.equal(f.flow.step(), 'leaving')
  f.posts[0].resolve(false)
  await first
  assert.equal(f.flow.step(), 'unsure')
  assert.equal(f.said(), 'count 1, wipe reads 1, asked 1, forget 1, post 1, go 0')

  const again = f.flow.press()
  assert.equal(f.flow.step(), 'checking')
  f.reads[1].resolve(true)
  await turn()
  assert.equal(f.flow.step(), 'leaving')
  assert.equal(f.said(), 'count 1, wipe reads 2, asked 1, forget 1, post 2, go 0')
  f.posts[1].resolve(false)
  await again
  assert.equal(f.flow.step(), 'unsure', 'a retry that fails again still says you may still be signed in')
  assert.deepEqual(f.calls.ask, [lossWarning(2)])

  const last = f.flow.press()
  f.reads[2].resolve(true)
  await turn()
  f.posts[2].resolve(true)
  await last
  assert.equal(f.said(), 'count 1, wipe reads 3, asked 1, forget 1, post 3, go 1')
})

for (const [why, read] of [
  ['the device copy is still there', (h: Held<boolean>) => h.resolve(false)],
  ['the read of the device copy fails', (h: Held<boolean>) => h.resolve(Promise.reject(new Error('no listing')) as never)],
] as const) {
  test(`(a) when ${why} after a failed sign-out, Try again asks as before and wipes again`, async () => {
    const f = offline()
    const first = f.flow.press()
    f.reads[0].resolve(false)
    await turn()
    f.posts[0].resolve(false)
    await first
    assert.equal(f.flow.step(), 'unsure')

    f.answer(true)
    const again = f.flow.press()
    read(f.reads[1])
    await turn()
    assert.deepEqual(f.calls.ask, [lossWarning(2), lossWarning(null)])
    f.posts[1].resolve(true)
    await again
    assert.equal(f.said(), 'count 2, wipe reads 2, asked 2, forget 2, post 2, go 1')
  })
}

test('(b) a wipe seen on an earlier press is not trusted later: a new read that sees the copy back asks again', async () => {
  const f = offline()
  const first = f.flow.press()
  f.reads[0].resolve(true)
  await turn()
  f.posts[0].resolve(false)
  await first
  assert.equal(f.said(), 'count 0, wipe reads 1, asked 0, forget 0, post 1, go 0')

  f.answer(false)
  const again = f.flow.press()
  f.reads[1].resolve(false)
  await again
  assert.equal(f.flow.step(), 'stayed')
  assert.deepEqual(f.calls.ask, [lossWarning(2)])
  assert.equal(f.said(), 'count 1, wipe reads 2, asked 1, forget 0, post 1, go 0')
})

test('(d) a second press while the first is checking asks once, forgets once and signs out once', async () => {
  const counted = held<number | null>()
  const f = fake({count: () => counted.promise})
  const first = f.flow.press()
  const second = f.flow.press()
  assert.equal(f.flow.step(), 'checking')
  counted.resolve(2)
  await Promise.all([first, second])
  assert.deepEqual(f.calls.ask, [lossWarning(2)])
  assert.deepEqual([f.calls.forget, f.calls.post, f.calls.go], [1, 1, 1])
})

test('(d) a press while signing out does not start a second sign-out', async () => {
  const posted = held<boolean>()
  const f = fake({post: () => (f.calls.post++, posted.promise)})
  const first = f.flow.press()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(f.flow.step(), 'leaving')
  const second = f.flow.press()
  posted.resolve(true)
  await Promise.all([first, second])
  assert.deepEqual([f.calls.count, f.calls.forget, f.calls.post, f.calls.go], [1, 1, 1, 1])
})

for (const [why, post] of [
  ['Barkever did not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['the request timed out', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
  ['Barkever answered with an error', () => Promise.resolve(false)],
] as const) {
  test(`(a) when ${why}, it says you may still be signed in and stays on the page`, async () => {
    const f = fake({post})
    await f.flow.press()
    assert.equal(f.flow.step(), 'unsure')
    assert.match(SAID.unsure, /may still be signed in/)
    assert.doesNotMatch(SAID.unsure, /signed out\b/i)
    assert.equal(f.calls.go, 0)
  })
}

test('(a) trying again after an unsure sign-out does not ask about changes already agreed to, and signs out once', async () => {
  let tries = 0
  const f = fake({count: () => (f.calls.count++, Promise.resolve(3)), post: () => Promise.resolve(++tries > 1)})
  await f.flow.press()
  assert.equal(f.flow.step(), 'unsure')
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(3)])
  assert.deepEqual([f.calls.count, f.calls.forget, f.calls.go], [2, 2, 1])
})

test('(a) a retry counts again: offline with nothing pending, then new edits, and the next Sign out asks before it wipes', async () => {
  const pending = [0, 2]
  const f = fake({count: () => (f.calls.count++, Promise.resolve(pending.shift()!)), post: () => Promise.resolve(false)})
  await f.flow.press()
  assert.equal(f.flow.step(), 'unsure')
  assert.deepEqual(f.calls.ask, [])
  f.answer(false)
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(2)])
  assert.equal(f.flow.step(), 'stayed')
  assert.deepEqual([f.calls.count, f.calls.forget], [2, 1])
})

test('(a) a retry counts again and asks only when there are more changes than the user agreed to lose', async () => {
  const pending = [3, 2, 4]
  const f = fake({count: () => (f.calls.count++, Promise.resolve(pending.shift()!)), post: () => Promise.resolve(false)})
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(3)])
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(3)], 'fewer than agreed: no second question')
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(3), lossWarning(4)], 'more than agreed: asks again')
  assert.deepEqual([f.calls.count, f.calls.forget], [3, 3])
})

test('(a) agreeing without a count never covers a later press', async () => {
  const f = fake({count: () => (f.calls.count++, Promise.resolve(null)), post: () => Promise.resolve(false)})
  await f.flow.press()
  await f.flow.press()
  assert.deepEqual(f.calls.ask, [lossWarning(null), lossWarning(null)])
})

test('staying signed in removes nothing and says so, then goes quiet', async () => {
  const f = fake({count: () => Promise.resolve(1)})
  f.answer(false)
  await f.flow.press()
  assert.equal(f.flow.step(), 'stayed')
  assert.equal(SAID.stayed, 'Still signed in. Nothing was removed.')
  assert.deepEqual([f.calls.forget, f.calls.post, f.calls.go], [0, 0, 0])
  f.fireTimers()
  assert.equal(f.flow.step(), 'idle')
  assert.equal(QUIET_AFTER_MS > 0, true)
})

test('(b) the quiet timer from an earlier stay never wipes a newer press that is still checking', async () => {
  const counted = held<number | null>()
  let first = true
  const f = fake({count: () => (first ? ((first = false), Promise.resolve(1)) : counted.promise)})
  f.answer(false)
  await f.flow.press()
  assert.equal(f.flow.step(), 'stayed')
  f.answer(true)
  const again = f.flow.press()
  f.fireTimers()
  assert.equal(f.flow.step(), 'checking')
  counted.resolve(0)
  await again
  assert.equal(f.calls.go, 1)
})

test('a sign-out request with no answer after 5 s still says Signing out and adds that Barkpark is slow, then signs out once', async () => {
  const posted = held<boolean>()
  const f = fake({post: () => (f.calls.post++, posted.promise)})
  const first = f.flow.press()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(f.flow.step(), 'leaving')
  assert.deepEqual(f.pending(), [SLOW_AFTER_MS])
  f.fireTimers()
  assert.equal(f.flow.step(), 'slow')
  assert.ok(SAID.slow.startsWith(SAID.leaving))
  assert.match(SAID.slow, /Barkpark is slow to answer/)
  await f.flow.press()
  posted.resolve(true)
  await first
  assert.deepEqual([f.calls.count, f.calls.forget, f.calls.post, f.calls.go], [1, 1, 1, 1])
})

test('an answered sign-out request never says Barkpark is slow afterwards', async () => {
  const f = fake({post: () => Promise.resolve(false)})
  await f.flow.press()
  assert.deepEqual(f.pending(), [])
  f.fireTimers()
  assert.equal(f.flow.step(), 'unsure')
})

function mount(flow: ReturnType<typeof leaver>) {
  document.body.innerHTML = '<input id="search" />'
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(createElement(SignOut, {flow})))
  const button = () => host.querySelector<HTMLButtonElement>('[data-testid="sign-out"]')!
  const said = () => host.querySelector<HTMLElement>('[data-testid="sign-out-said"]')!
  return {host, root, button, said}
}

test('(d) one live region says each step in place, and nothing else announces it', async () => {
  const counted = held<number | null>()
  const posted = held<boolean>()
  const f = fake({count: () => counted.promise, post: () => posted.promise})
  const m = mount(f.flow)
  assert.equal(m.host.querySelectorAll('[role="status"], [role="alert"], [aria-live]').length, 1)
  assert.equal(m.said().textContent, '')
  const region = m.said()
  act(() => m.button().click())
  assert.equal(m.said().textContent, SAID.checking)
  assert.equal(m.button().getAttribute('aria-disabled'), 'true')
  counted.resolve(0)
  await settle()
  assert.equal(m.said().textContent, SAID.leaving)
  act(() => m.button().click())
  posted.resolve(false)
  await settle()
  assert.equal(m.said().textContent, SAID.unsure)
  assert.ok(m.said() === region)
  assert.equal(m.button().getAttribute('aria-disabled'), null)
  assert.equal(document.getElementById('heard'), null)
  assert.equal(f.calls.forget, 1)
  act(() => m.root.unmount())
})

test('(c) closing the view mid-check writes nothing into it, and the sign-out still finishes once', async () => {
  const counted = held<number | null>()
  const errors: unknown[] = []
  const error = console.error
  console.error = (...a: unknown[]) => void errors.push(a)
  try {
    const f = fake({count: () => counted.promise})
    let closed = false
    let heardWhenClosed = 0
    const watched = {...f.flow, subscribe: (l: () => void) => f.flow.subscribe(() => (closed && heardWhenClosed++, l()))}
    const m = mount(watched)
    act(() => m.button().click())
    act(() => m.root.unmount())
    closed = true
    counted.resolve(0)
    await settle()
    assert.equal(heardWhenClosed, 0)
    assert.equal(m.host.innerHTML, '')
    assert.equal(f.calls.go, 1)
    assert.deepEqual(errors, [])
    const back = mount(f.flow)
    assert.equal(back.said().textContent, SAID.leaving)
    act(() => back.root.unmount())
  } finally {
    console.error = error
  }
})

test('(e) focus stays where you put it while it checks and after you stay', async () => {
  const counted = held<number | null>()
  const f = fake({count: () => counted.promise})
  f.answer(false)
  const m = mount(f.flow)
  m.button().focus()
  act(() => m.button().click())
  const search = document.getElementById('search')!
  search.focus()
  counted.resolve(4)
  await settle()
  assert.equal(f.flow.step(), 'stayed')
  assert.equal(document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.id, 'search')
  act(() => m.root.unmount())
})

// The real read, with this browser's storage stubbed: localStorage from happy-dom and an
// indexedDB.databases() listing the test sets. The replica name stays set for the rest of the file.
async function realRead(body: (listed: (...names: string[]) => void, unlist: (to?: () => Promise<{name: string}[]>) => void) => Promise<void>) {
  let listing: (() => Promise<{name: string}[]>) | undefined
  const stubs = {localStorage: win.localStorage, indexedDB: {get databases() { return listing }}}
  const before = Object.fromEntries(Object.keys(stubs).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries(stubs)) Object.defineProperty(globalThis, k, {value: v, configurable: true, writable: true})
  const warn = console.warn
  console.warn = () => {}
  try {
    await body(
      (...names) => (listing = () => Promise.resolve(names.map((name) => ({name})))),
      (to) => (listing = to),
    )
  } finally {
    console.warn = warn
    for (const [k, d] of Object.entries(before)) d ? Object.defineProperty(globalThis, k, d) : delete (globalThis as Record<string, unknown>)[k]
  }
}

test('the real wipe read looks afresh at each press: owner entry, edits held in memory and the replica database must all be gone', () =>
  realRead(async (listed, unlist) => {
    assert.equal(await wipedNow(), false, 'no replica named in this tab: cannot tell')
    nameReplica('replica-here')

    win.localStorage.setItem('barkever-owner', 'kept')
    listed()
    assert.equal(await wipedNow(), false, 'the owner entry is still there')
    win.localStorage.removeItem('barkever-owner')
    assert.equal(await wipedNow(), true, 'owner entry, held edits and database all gone')

    listed('replica-here', 'replica-other')
    assert.equal(await wipedNow(), false, 'the replica database is listed again')
    listed('replica-other')
    assert.equal(await wipedNow(), true)

    unlist(undefined)
    assert.equal(await wipedNow(), false, 'no database listing in this browser')
    unlist(() => Promise.reject(new Error('listing failed')))
    assert.equal(await wipedNow().catch(() => false), false, 'a failed listing')
  }))

test('(a) a database listing that never answers counts as not gone after 5 s, so a retry cannot hang on «Checking…»', (t) =>
  realRead(async (_listed, unlist) => {
    nameReplica('replica-here')
    win.localStorage.removeItem('barkever-owner')
    unlist(() => new Promise<{name: string}[]>(() => {}))
    t.mock.timers.enable({apis: ['setTimeout']})
    try {
      const read = wipedNow()
      t.mock.timers.tick(5000)
      const got = await Promise.race([read, new Promise((done) => setImmediate(() => done('still waiting')))])
      assert.equal(got, false, 'the listing never answered: not gone, and the press is free again')
    } finally {
      t.mock.timers.reset()
    }
  }))

// Another tab's unsent text lives only in the shared journal (localStorage, `${replica}-journal`).
const otherTabJot = JSON.stringify({'note-in-other-tab': {seq: 1, steps: [{seq: 1, tab: 'other-tab', base: [], after: [{id: 'b1', type: 'paragraph'}]}]}})

test('the real wipe read: an edit jotted in another tab is not gone, so Try again asks before it signs out', () =>
  realRead(async (listed) => {
    nameReplica('replica-here')
    listed()
    win.localStorage.setItem('barkever-owner', 'kept')
    const counts = [held<number | null>(), held<number | null>(), held<number | null>()]
    const posts = [held<boolean>(), held<boolean>(), held<boolean>()]
    const f = fake({
      wiped: () => (f.calls.wiped++, wipedNow()),
      count: () => counts[f.calls.count++].promise,
      forget: () => (f.calls.forget++, win.localStorage.removeItem('barkever-owner'), Promise.resolve()),
      post: () => posts[f.calls.post++].promise,
    })
    counts[0].resolve(2)
    posts[0].resolve(false)
    await f.flow.press()
    assert.equal(f.flow.step(), 'unsure')
    assert.equal(f.said(), 'count 1, wipe reads 1, asked 1, forget 1, post 1, go 0')
    assert.equal(await wipedNow(), true, 'this tab wiped and nothing is jotted: gone')

    win.localStorage.setItem('replica-here-journal', otherTabJot)
    assert.equal(await wipedNow(), false, 'another tab jotted an edit: not gone')
    counts[1].resolve(null)
    posts[1].resolve(false)
    await f.flow.press()
    assert.deepEqual(f.calls.ask, [lossWarning(2), lossWarning(null)], 'Try again asks about the other tab\'s edit')
    assert.equal(f.said(), 'count 2, wipe reads 2, asked 2, forget 2, post 2, go 0')

    win.localStorage.removeItem('replica-here-journal')
    posts[2].resolve(true)
    await f.flow.press()
    assert.equal(f.said(), 'count 2, wipe reads 3, asked 2, forget 2, post 3, go 1', 'journal clean again: only the request is sent')
  }))

test('the real wipe read: a write that failed and is held in memory is not gone; once it is written, it is gone', () =>
  realRead(async (listed) => {
    nameReplica('replica-here')
    listed()
    assert.equal(await wipedNow(), true, 'clean journal, nothing unwritten, owner entry and database gone')
    const write = held<string>()
    const failed = recorded('note-write-failed', write.promise)
    write.resolve(Promise.reject(new Error('disk full')) as never)
    assert.equal(await failed, undefined)
    assert.equal(await wipedNow(), false, 'a failed write is still held in this tab')
    assert.equal(await recorded('note-write-failed', Promise.resolve('written')), 'written')
    assert.equal(await wipedNow(), true, 'written now: nothing held, gone again')
  }))

test('the real wipe read: with the journal clean and nothing unwritten, gone needs nothing typed either', () =>
  realRead(async (listed) => {
    nameReplica('replica-here')
    listed()
    assert.equal(await wipedNow(), true, 'clean journal, nothing unwritten, owner entry and database gone')
    // Typed edits stay in memory for the rest of this file, so this check runs last.
    markDirty('note-typed-after-the-wipe', 'body')
    assert.equal(await wipedNow(), false, 'an edit typed after the wipe is held in memory')
  }))
