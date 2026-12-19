import {bare} from './note-docs.ts'

export type Inline = {type: string; value?: string; text?: string; docId?: string; target?: string; alias?: string; children?: Inline[]}
export type Item = Inline[] | string | {content?: Inline[]; text?: string; checked?: boolean; children?: Block[]}
export type Block = {id: string; type: string; level?: number; text?: string; content?: Inline[]; items?: Item[]; task?: boolean; ordered?: boolean; start?: number; caption?: string; value?: unknown; code?: unknown; lang?: string; src?: string; alt?: string; width?: number | string; height?: number | string}

export type Conflict = {_key: string; by?: string; at: string; title?: string; body?: {blocks: Block[]}; tags?: string[]; notebook?: {_ref: string; _type?: string} | null; clash: string[]}
export type Note = {id: string; title: string; notebook: string | null; tags: string[]; blocks: Block[]; links: string[]; updatedAt: string; rev: string; conflicts: Conflict[]; gen: number; trashed?: string; unreadable?: string[]; held?: true}
export type Notebook = {id: string; name: string; parent: string | null}
export type Library = {notes: Note[]; notebooks: Notebook[]}
export type Prefs = {shortcuts: string[]; recents: string[]}

export const UNTITLED = 'Untitled'

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

const inlinesIn = (c: unknown): Inline[] => (Array.isArray(c) ? (c.filter(isObject) as Inline[]) : [])

export const childrenOf = (x: Inline): Inline[] => inlinesIn(x.children)

export function contentOf(x: {content?: Inline[]; text?: string}): Inline[] {
  const c = inlinesIn(x.content)
  return c.length ? c : x.text ? [{type: 'text', value: x.text}] : []
}

export const itemContent = (it: Item): Inline[] => (typeof it === 'string' ? [{type: 'text', value: it}] : Array.isArray(it) ? inlinesIn(it) : isObject(it) ? contentOf(it) : [])

const LISTS = ['list', 'bulletList', 'bullet_list', 'bulleted-list', 'bulleted_list', 'ordered-list', 'numbered_list']
const NUMBERED = ['ordered-list', 'numbered_list']

export const isListType = (type: string): boolean => LISTS.includes(type)

export const asList = (b: Block): Block => (b.type !== 'list' && isListType(b.type) && Array.isArray(b.items) ? {...b, type: 'list', ordered: b.ordered === true || NUMBERED.includes(b.type)} : b)

export const itemsOf = (b: Block): Item[] => (Array.isArray(b.items) ? b.items : [])

export function nestedOf(it: Item): Block[] {
  const children = isObject(it) ? it.children : undefined
  return Array.isArray(children) ? children.filter(isObject).map((c) => asList(c as Block)) : []
}

export const nestedLists = (it: Item): Block[] => nestedOf(it).filter((c) => c.type === 'list' && Array.isArray(c.items))

export const listStart = ({start}: Block): number | undefined => (Number.isInteger(start) && start !== 1 ? start : undefined)

export const leafText = (x: Inline): string | undefined => x.value || x.text

export type Title = (id?: string) => string | undefined

export const titleIn =
  (byId: ReadonlyMap<string | undefined, Note>): Title =>
  (id) => {
    const n = byId.get(id)
    return n && (n.title || UNTITLED)
  }

const stored: Title = () => undefined
export const linkId = (id?: string) => (typeof id === 'string' ? bare(id) || undefined : undefined)

function inline(c: Inline[], title: Title): string {
  return c.map((x) => (x.type === 'wikilink' ? linkWords(x, title) : leafText(x) || inline(childrenOf(x), title))).join('')
}

export function linkWords(x: Inline, title: Title): string {
  const words = inline(childrenOf(x), title)
  return (x.alias == null && words === x.target && title(linkId(x.docId))) || words
}

export const linkMissing = (x: Inline, title: Title): boolean => !title(linkId(x.docId))

export const inlineText = (c: Inline[] = []): string => inline(inlinesIn(c), stored)

export const itemText = (it: Item, title: Title): string => inline(itemContent(it), title)

export function codeOf(b: Block): string {
  const v = b.value ?? b.code ?? b.text ?? b.content
  return typeof v === 'string' ? v : Array.isArray(v) ? inlineText(v as Inline[]) : ''
}

function shownText(b: Block, title: Title): string {
  if (b.type === 'code') return codeOf(b)
  if (b.type === 'list') return itemsOf(b).flatMap((it) => [inline(itemContent(it), title), ...nestedOf(it).map((c) => shownText(c, title))]).filter(Boolean).join(' · ')
  return inline(contentOf(b), title)
}

export const blockText = (b: Block): string => shownText(b, stored)

const inlines = (b: Block): Inline[] => (b.type === 'list' ? itemsOf(b).flatMap((it) => [...itemContent(it), ...nestedOf(it).flatMap(inlines)]) : contentOf(b))

export function wikilinks(blocks: Block[]): string[] {
  const out = new Set<string>()
  const walk = (c: Inline[]) => c.forEach((x) => {
    const id = x.type === 'wikilink' && (linkId(x.docId) ?? linkId(x.target))
    if (id) out.add(id)
    else walk(childrenOf(x))
  })
  blocks.forEach((b) => walk(inlines(b)))
  return [...out]
}

export function linkContext(blocks: Block[], target: string, title: Title): string {
  const b = blocks.find((b) => wikilinks([b]).includes(target))
  return b ? shownText(b, title) : ''
}

// A paragraph reads first and a list next, so a heading above them is skipped. A note whose words sit only in a
// heading, quote or code block still shows them: No text yet would say the note is empty when it is not.
export function snippet(n: Note, title: Title): string {
  const blocks = n.blocks.map(asList)
  const words = (b: Block) => !!blockText(b).trim()
  const b = blocks.find((b) => b.type === 'paragraph' && words(b)) ?? blocks.find((b) => b.type === 'list' && words(b)) ?? blocks.find(words)
  if (!b) return 'No text yet'
  return b.type === 'code' ? codeOf(b).split('\n').find((l) => l.trim())!.trim() : shownText(b, title)
}

export function hitLine(n: Note, words: string[], title: Title): string | undefined {
  const has = (t: string) => words.some((w) => t.toLowerCase().includes(w))
  const b = n.blocks.find((b) => has(blockText(b)))
  if (b?.type === 'code') return codeOf(b).split('\n').find(has)?.trim()
  return b && shownText(b, title)
}

const EMPTYABLE = new Set(['paragraph', 'heading', 'blockquote', 'text', 'strong', 'em', 'underline', 'strikethrough', 'code', ...LISTS])
const NAMES = new Set(['id', 'type', '_key', '_type'])
// A list's start number is a flag like ordered: an empty numbered list holds no words whatever number it starts at.
const FLAGS = new Set(['level', 'task', 'ordered', 'checked', 'start'])

const quiet = ([k, v]: [string, unknown]) => NAMES.has(k) || (FLAGS.has(k) && (typeof v === 'number' || typeof v === 'boolean')) || holdsNothing(v)

export const holdsNothing = (x: unknown): boolean =>
  x == null ||
  (typeof x === 'string' && !x.trim()) ||
  (Array.isArray(x) && x.every(holdsNothing)) ||
  (typeof x === 'object' && !Array.isArray(x) && (!('type' in x) || EMPTYABLE.has(String(x.type))) && Object.entries(x).every(quiet))

export const isBlank = (n: Note) => !n.title.trim() && n.blocks.every(holdsNothing)

export const emptyParagraph = (id: string): Block => ({id, type: 'paragraph', content: []})
