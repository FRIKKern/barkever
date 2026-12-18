import {asList, inlineText, itemContent, itemsOf, itemText, UNTITLED, type Block, type Item, type Note, type Title} from './model.ts'
import type {Shelf} from './notebooks.ts'
import {newest} from './search.ts'

type Task = {line: string; box: string; text: string; done: boolean; depth: number}
type Card = {note: string; title: string; block: string; tasks: Task[]}
export type Column = {notebook: string | null; name: string; cards: Card[]; open: number; done: number}
export type Board = {columns: Column[]; open: number; done: number; lists: number}

export const summary = (b: Board) => (b.lists ? `${b.open} open · ${b.done} done · from ${b.lists} checklist${b.lists === 1 ? '' : 's'}` : 'No checklists yet. Start a line in a note with [ ] and a space.')

export type Spot = {block: string; item: number; nth?: number}

export function textSum(it: Item): string {
  let h = 0x811c9dc5
  for (const c of inlineText(itemContent(it))) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193)
  return (h >>> 0).toString(36)
}

export const lineKey = (block: string, item: number, it: Item, nth: number) => `${block}:${item}:${textSum(it)}:${nth}`

type Line = Spot & {sum: string; nth: number}

export function lineOf(line?: string): Line | undefined {
  const m = line?.match(/^(.+):(\d{1,6}):([0-9a-z]{1,7}):(\d{1,6})$/)
  return m ? {block: m[1], item: Number(m[2]), sum: m[3], nth: Number(m[4])} : undefined
}

const isChecklist = (b: Block) => b.type === 'list' && b.task === true

const isRecord = <T,>(x: T): x is Exclude<T, unknown[] | string | null | undefined> => !!x && typeof x === 'object' && !Array.isArray(x)

const childLists = (it: Item): Block[] => (isRecord(it) && Array.isArray(it.children) ? it.children.filter((c) => isRecord(c) && isChecklist(asList(c))) : [])

function names(blocks: Block[]): Map<Block, string> {
  const named = new Map<Block, string>()
  const taken = new Set<string>()
  const visit = (list: Block) => {
    let name = String(list.id)
    for (let k = 1; taken.has(name); k++) name = `${list.id}~${k}`
    taken.add(name)
    named.set(list, name)
    itemsOf(list).forEach((it) => childLists(it).forEach(visit))
  }
  blocks.filter(isChecklist).forEach(visit)
  return named
}

export function findLine(blocks: Block[], line?: string): Spot | 'gone' | undefined {
  const at = lineOf(line)
  if (!at) return
  const named = names(blocks)
  const lists = blocks.filter(isChecklist)
  const own = lists.find((b) => named.get(b) === at.block)
  const near = own && itemIn(own, at)
  if (own && near !== undefined) return spotIn(lists, own, near)
  const moved = lists.find((b) => hits(b, at).length)
  return moved ? spotIn(lists, moved, hits(moved, at)[0]) : 'gone'
}

function spotIn(lists: Block[], list: Block, item: number): Spot {
  const nth = lists.filter((b) => b.id === list.id && itemsOf(b).length).indexOf(list)
  return {block: list.id, item, ...(nth > 0 && {nth})}
}

const hits = (b: Block, at: Line) => itemsOf(b).flatMap((it, i) => (textSum(it) === at.sum ? [i] : []))

function itemIn(b: Block, at: Line): number | undefined {
  const twins = hits(b, at)
  return at.nth < twins.length ? twins[at.nth] : twins.sort((x, y) => Math.abs(x - at.item) - Math.abs(y - at.item))[0]
}

const done = (it: Item) => typeof it === 'object' && !Array.isArray(it) && it.checked === true

function tasksIn(list: Block, line: (i: number) => string, depth: number, title: Title, named: Map<Block, string>): Task[] {
  const boxes = keysOf(named.get(list)!, itemsOf(list))
  return itemsOf(list).flatMap((it, i) => {
    const text = itemText(it, title).trim()
    const own = text ? [{line: line(i), box: boxes[i], text, done: done(it), depth}] : []
    const nested = childLists(it).flatMap((b) => tasksIn(b, () => line(i), depth + 1, title, named))
    return [...own, ...nested]
  })
}

const flip = (it: Item): Item => (typeof it === 'object' && !Array.isArray(it) ? {...it, checked: !done(it)} : {content: itemContent(it), checked: true})

export function ticked(blocks: Block[], box: string): Block[] {
  const at = lineOf(box)
  if (!at) return blocks
  const named = names(blocks)
  const tick = (list: Block): Block => {
    if (!Array.isArray(list.items)) return list
    const hit = named.get(list) === at.block ? itemIn(list, at) : undefined
    return {...list, items: list.items.map((it, i) => under(i === hit ? flip(it) : it))}
  }
  const under = (it: Item): Item => (isRecord(it) && Array.isArray(it.children) ? {...it, children: it.children.map((c) => (named.has(c) ? tick(c) : c))} : it)
  return blocks.map((b) => (named.has(b) ? tick(b) : b))
}

function keysOf(block: string, items: Item[]): string[] {
  const sums = items.map(textSum)
  return items.map((it, i) => lineKey(block, i, it, sums.slice(0, i).filter((s) => s === sums[i]).length))
}

function cardsOf(n: Note, title: Title): Card[] {
  const named = names(n.blocks)
  return n.blocks
    .filter(isChecklist)
    .map((b) => {
      const block = named.get(b)!
      const keys = keysOf(block, itemsOf(b))
      return {note: n.id, title: n.title || UNTITLED, block, tasks: tasksIn(b, (i) => keys[i], 0, title, named)}
    })
    .filter((c) => c.tasks.length)
}

type Planned = {cards: Card[]; titles: [string | undefined, string | undefined][]}
const planned = new WeakMap<Note, Planned>()

function plan(n: Note, title: Title): Card[] {
  const hit = planned.get(n)
  if (hit && hit.titles.every(([id, t]) => title(id) === t)) return hit.cards
  const titles: Planned['titles'] = []
  const cards = cardsOf(n, (id) => {
    const t = title(id)
    titles.push([id, t])
    return t
  })
  planned.set(n, {cards, titles})
  return cards
}

const count = (cards: Card[], state: boolean) => cards.reduce((sum, c) => sum + c.tasks.filter((t) => t.done === state).length, 0)

export function board(notes: Note[], shelf: Shelf, title: Title): Board {
  const rank = new Map(shelf.roots.flatMap((nb) => [nb, ...shelf.children(nb.id)]).map((nb, i) => [nb.id, i]))
  const byNotebook = new Map<string | null, Card[]>()
  const withCards = notes.map((n) => ({n, cards: plan(n, title)})).filter((x) => x.cards.length)
  for (const {n, cards} of withCards.sort((a, b) => newest(a.n, b.n))) {
    const home = n.notebook && shelf.byId.has(n.notebook) ? n.notebook : null
    const column = byNotebook.get(home)
    if (column) column.push(...cards)
    else byNotebook.set(home, [...cards])
  }
  const at = (id: string | null) => (id === null ? rank.size + 1 : rank.get(id) ?? rank.size)
  const columns = [...byNotebook]
    .sort(([a], [b]) => at(a) - at(b))
    .map(([notebook, cards]) => ({notebook, name: notebook ? shelf.byId.get(notebook)!.name : 'No notebook', cards, open: count(cards, false), done: count(cards, true)}))
  return {columns, open: columns.reduce((s, c) => s + c.open, 0), done: columns.reduce((s, c) => s + c.done, 0), lists: columns.reduce((s, c) => s + c.cards.length, 0)}
}
