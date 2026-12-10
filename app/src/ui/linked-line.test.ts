import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Window} from 'happy-dom'
import {register} from 'tsx/esm/api'
import type {Block} from '../lib/model.ts'

const VIEW = 500
const window = new Window({width: 1000, height: VIEW})
const {document} = window
Object.assign(globalThis, {
  document,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  CSS: window.CSS,
  MutationObserver: window.MutationObserver,
  innerHeight: VIEW,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
})
const unregister = register()
const {followLinkedLine} = await import('./linked-line.ts')
const {lineKey} = await import('../lib/board.ts')
await unregister()

const frames = () => new Promise((resolve) => setTimeout(resolve, 40))
const text = (value: string) => ({type: 'text', value})
const item = {content: [text('Buy stamps')], checked: false}
const list = {id: 'check', type: 'list', task: true, items: [item]} as Block
const line = lineKey('check', 0, item, 0)

async function armedUnderTitle(t: {after: (fn: () => void) => void}) {
  document.body.innerHTML = '<div class="app"><main class="editor"><div class="ed-scroll" style="overflow-y: auto"><textarea></textarea><div id="root"><div class="blocks"><ul data-bp-id="check"><li>Buy stamps</li></ul></div></div></div></main></div>'
  const port = document.querySelector('.ed-scroll') as unknown as HTMLElement
  const title = document.querySelector('textarea') as unknown as HTMLTextAreaElement
  const row = document.querySelector('li') as unknown as HTMLElement
  const rect = (top: number, height: number) => ({top, bottom: top + height, left: 0, right: 1000, width: 1000, height, x: 0, y: top, toJSON: () => ({})})
  let rowY = 100
  let reveals = 0
  port.getBoundingClientRect = () => rect(0, VIEW)
  row.getBoundingClientRect = () => rect(rowY - port.scrollTop, 20)
  row.scrollIntoView = () => {
    reveals++
    port.scrollTop = rowY - VIEW / 2
  }
  const blocks = [{id: 'intro', type: 'paragraph', content: [text('Notes')]} as Block, list]
  const tracker = followLinkedLine(document.getElementById('root') as unknown as HTMLElement, null, line, () => line, () => blocks)
  t.after(() => tracker.stop())
  await frames()
  title.focus()

  const remoteEdit = (nextRowY: number, anchoredTop?: number) => {
    const applied = tracker.beforeRemoteUpdate(blocks)
    rowY = nextRowY
    if (anchoredTop !== undefined) scrollTo(anchoredTop)
    applied()
  }
  const scrollTo = (top: number, timeStamp?: number) => {
    port.scrollTop = top
    const event = new window.Event('scroll')
    if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', {value: timeStamp})
    port.dispatchEvent(event as unknown as Event)
  }
  const press = (key: string) => {
    const event = new window.KeyboardEvent('keydown', {key, bubbles: true})
    Object.defineProperty(event, 'isTrusted', {value: true})
    title.dispatchEvent(event as unknown as Event)
    return event.timeStamp
  }
  remoteEdit(2000)
  await frames()
  assert.equal(reveals, 0)
  const blurred = async () => {
    title.blur()
    await frames()
    return reveals
  }
  return {press, remoteEdit, scrollTo, blurred}
}

test('an arrow key in the title, then a remote edit that anchors the scroll within the key window, keeps the reveal', async (t) => {
  const {press, remoteEdit, blurred} = await armedUnderTitle(t)
  press('ArrowRight')
  remoteEdit(2600, 600)
  assert.equal(await blurred(), 1)
})

test('PageDown in the title that scrolls the note down cancels the reveal', async (t) => {
  const {press, scrollTo, blurred} = await armedUnderTitle(t)
  press('PageDown')
  scrollTo(450)
  assert.equal(await blurred(), 0)
})

test('PageDown in the title followed by a downward scroll after 100 ms keeps the reveal', async (t) => {
  const {press, scrollTo, blurred} = await armedUnderTitle(t)
  const keyTime = press('PageDown')
  scrollTo(450, keyTime + 101)
  assert.equal(await blurred(), 1)
})

test('PageDown in the title, then a remote edit that anchors the scroll up, keeps the reveal', async (t) => {
  const {press, scrollTo, remoteEdit, blurred} = await armedUnderTitle(t)
  scrollTo(300)
  press('PageDown')
  remoteEdit(1800, 100)
  assert.equal(await blurred(), 1)
})

test('PageUp in the title that scrolls the note up cancels the reveal', async (t) => {
  const {press, scrollTo, blurred} = await armedUnderTitle(t)
  scrollTo(300)
  press('PageUp')
  scrollTo(0)
  assert.equal(await blurred(), 0)
})

for (const {key, matchingTop, oppositeTop} of [
  {key: 'Home', matchingTop: 0, oppositeTop: 600},
  {key: 'End', matchingTop: 600, oppositeTop: 0},
]) {
  test(`${key} in the title cancels the reveal when the note scrolls in its direction`, async (t) => {
    const {press, scrollTo, blurred} = await armedUnderTitle(t)
    scrollTo(300)
    const keyTime = press(key)
    scrollTo(matchingTop, keyTime + 1)
    assert.equal(await blurred(), 0)
  })

  test(`${key} in the title keeps the reveal when the note scrolls in the opposite direction`, async (t) => {
    const {press, scrollTo, blurred} = await armedUnderTitle(t)
    scrollTo(300)
    const keyTime = press(key)
    scrollTo(oppositeTop, keyTime + 1)
    assert.equal(await blurred(), 1)
  })
}

test('a plain scroll with no key or press keeps the reveal', async (t) => {
  const {scrollTo, blurred} = await armedUnderTitle(t)
  scrollTo(600)
  assert.equal(await blurred(), 1)
})
