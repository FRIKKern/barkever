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
const {followLinkedLine, lineIn} = await import('./linked-line.ts')
const {board, findLine, lineKey} = await import('../lib/board.ts')
const {shelve} = await import('../lib/notebooks.ts')
await unregister()

const frames = () => new Promise((resolve) => setTimeout(resolve, 40))
const text = (value: string) => ({type: 'text', value})
const item = {content: [text('Buy stamps')], checked: false}
const list = {id: 'check', type: 'list', task: true, items: [item]} as Block
const line = lineKey('check', 0, item, 0)

async function armedUnderTitle(t: {after: (fn: () => void) => void}) {
  document.body.innerHTML = '<div class="app"><main class="editor"><div class="ed-scroll" style="overflow-y: auto"><textarea></textarea><div id="root"><div class="blocks"><ul class="tasks" data-bp-id="check"><li>Buy stamps</li></ul></div></div></div></main></div>'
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

test('a line in a checklist that repeats a block id opens its own row, in the editor and in the read-only note, past plain lists with that id', () => {
  const task = (id: string, ...words: string[]) => ({id, type: 'list', task: true, items: words.map((w) => ({text: w}))}) as Block
  const plain = {id: 'c', type: 'list', items: [{text: 'Plain'}]} as Block
  const blocks: Block[] = [plain, {...task('c', 'Pack tent', 'Oil'), items: [{text: 'Pack tent', children: [task('c', 'Pack tent', 'Oil')]}, {text: 'Oil'}]}, {...plain, type: 'paragraph'}, task('c'), task('c', 'Pack tent', 'Oil')]
  const note = {id: 'n', title: 'n', notebook: 'a', tags: [], blocks, links: [], updatedAt: '', rev: '', conflicts: [], gen: 0}
  const lines = board([note], shelve([{id: 'a', name: 'A', parent: null}]), () => undefined).columns[0].cards.flatMap((c) => c.tasks.filter((t) => !t.depth).map((t) => t.line))
  const views = [
    {list: (rows: string) => `<ul data-type="taskList" data-bp-id="c">${rows}</ul>`, row: (id: string, words: string) => `<li${id && ` id="${id}"`} data-checked="false"><p>${words}</p>`, plain: '<ul data-bp-id="c"><li>Plain</li></ul><p data-bp-id="c">Plain</p>'},
    {list: (rows: string) => `<ul class="tasks" data-bp-id="c">${rows}</ul>`, row: (id: string, words: string) => `<li${id && ` id="${id}"`}><span class="li-t">${words}</span>`, plain: '<ul><li>Plain</li></ul><p>Plain</p>'},
  ]
  for (const {list, row, plain: plainHtml} of views) {
    const nested = list(`${row('', 'Pack tent')}</li>${row('', 'Oil')}</li>`)
    const html = `<div class="blocks">${plainHtml}${list(`${row('a0', 'Pack tent')}${nested}</li>${row('a1', 'Oil')}</li>`)}${list('')}${list(`${row('b0', 'Pack tent')}</li>${row('b1', 'Oil')}</li>`)}</div>`
    document.body.innerHTML = html
    const rows = lines.map((l) => {
      const spot = findLine(blocks, l)
      return spot && spot !== 'gone' ? lineIn(document.body as unknown as Element, spot)?.id : undefined
    })
    assert.deepEqual(rows, ['a0', 'a1', 'b0', 'b1'], html)
  }
})
