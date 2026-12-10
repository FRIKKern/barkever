import {isListType} from '../lib/model'
import {fromServer, type Doc, type DocType} from '../replica/note'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const nonemptyString = (value: unknown): value is string => isString(value) && value.length > 0
const isBoolean = (value: unknown) => typeof value === 'boolean'
const optional = (value: unknown, valid: (value: unknown) => boolean) => value == null || valid(value)
const optionalStrings = (...values: unknown[]) => values.every((value) => optional(value, isString))
const arrayOf = (value: unknown, valid: (value: unknown) => boolean) => Array.isArray(value) && value.every(valid)
const whenArray = (value: unknown, valid: (value: unknown) => boolean) => !Array.isArray(value) || value.every(valid)
const recordsIn = (value: unknown, valid: (value: Record<string, unknown>) => boolean) => whenArray(value, (entry) => !isRecord(entry) || valid(entry))
const strings = (value: unknown) => arrayOf(value, isString)
const ref = (value: unknown) => isRecord(value) && nonemptyString(value._ref) && optionalStrings(value._type, value._key)

const inlines = (value: unknown) => arrayOf(value, inline)
const blocks = (value: unknown) => arrayOf(value, block)
const body = (value: unknown) => isRecord(value) && blocks(value.blocks)

function inline(value: unknown): boolean {
  return isRecord(value) && nonemptyString(value.type)
    && (optional(value.value, isString)
      || (value.type === 'text' && typeof value.value === 'number' && Number.isFinite(value.value)))
    && optionalStrings(value.text, value.docId, value.target, value.alias)
    && (value.children === undefined || inlines(value.children))
}

function decodeListItem(value: string): unknown[] | undefined {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && isRecord(parsed[0]) ? parsed : undefined
  } catch {
    return undefined
  }
}

function listItem(item: unknown): boolean {
  if (isString(item)) return recordsIn(decodeListItem(item), inline)
  if (Array.isArray(item)) return recordsIn(item, inline)
  return !isRecord(item) || (optionalStrings(item.text) && recordsIn(item.content, inline)
    && recordsIn(item.children, (child) => optional(child.id, nonemptyString) && blockFields(child, true)))
}

function block(value: unknown): boolean {
  return isRecord(value) && nonemptyString(value.id) && nonemptyString(value.type) && blockFields(value)
}

function blockFields(value: Record<string, unknown>, nested = false): boolean {
  const list = isString(value.type) && isListType(value.type)
  return optionalStrings(value.text, value.caption, value.lang, value.src, value.alt)
    && optional(value.level, Number.isFinite)
    && (nested || list ? recordsIn(value.content, inline) : optional(value.content, inlines))
    && optional(value.width, dimension) && optional(value.height, dimension)
    && (!list || (optional(value.task, isBoolean) && whenArray(value.items, listItem)))
}

const dimension = (value: unknown) => isString(value) || Number.isFinite(value)

const inlinesAsRead = (value: unknown[]) => value.map(inlineAsRead)

function inlineAsRead(value: unknown): unknown {
  if (!isRecord(value) || value.children === undefined) return value
  return {...value, children: Array.isArray(value.children) ? inlinesAsRead(value.children) : []}
}

function encodedItemAsRead(item: string): string {
  const decoded = decodeListItem(item)
  if (!decoded) return item
  const read = JSON.stringify(inlinesAsRead(decoded))
  return read === JSON.stringify(decoded) ? item : read
}

function itemAsRead(item: unknown): unknown {
  if (isString(item)) return encodedItemAsRead(item)
  if (Array.isArray(item)) return inlinesAsRead(item)
  if (!isRecord(item)) return item
  return {
    ...item,
    ...(Array.isArray(item.content) && {content: inlinesAsRead(item.content)}),
    ...(Array.isArray(item.children) && {children: item.children.map((child) => blockAsRead(child, true))}),
  }
}

function blockAsRead(value: unknown, nested = false): unknown {
  if (!isRecord(value)) return value
  const list = isString(value.type) && isListType(value.type)
  const content = value.content
  return {
    ...value,
    ...(Array.isArray(content) ? {content: inlinesAsRead(content)} : content != null && !nested && !list && {content: []}),
    ...(list && Array.isArray(value.items) && {items: value.items.map(itemAsRead)}),
  }
}

function bodyAsRead(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.blocks)) return undefined
  const read = {...value, blocks: value.blocks.map((block) => blockAsRead(block))}
  return body(read) ? read : undefined
}

const conflict = (value: unknown) => isRecord(value) && nonemptyString(value._key) && isString(value.at) && strings(value.clash)
  && optionalStrings(value.title, value.by) && optional(value.body, body) && optional(value.tags, strings) && optional(value.notebook, ref)

const text = (value: unknown) => optional(value, isString)

const FIELDS: Record<DocType, Record<string, (value: unknown) => boolean>> = {
  notebook: {_updatedAt: text, name: text, parent: (value) => optional(value, ref)},
  note: {
    _updatedAt: text, title: text, by: text, trashed: text,
    notebook: (value) => optional(value, ref),
    tags: (value) => optional(value, strings),
    body: (value) => optional(value, body),
    links: (value) => optional(value, (links) => arrayOf(links, ref)),
    conflicts: (value) => optional(value, (conflicts) => arrayOf(conflicts, conflict)),
  },
}

export function readServerDoc(row: Record<string, unknown>): Doc {
  const doc = fromServer(row)
  const valid = FIELDS[doc._type]
  const fields = Object.keys(valid).filter((field) => !valid[field](row[field]))
  if (!fields.length) return doc
  const read: Record<string, unknown> = {...doc}
  for (const field of fields) delete read[field]
  const body = fields.includes('body') ? bodyAsRead(row.body) : undefined
  return {...read, ...(body !== undefined && {body}), _raw: structuredClone(Object.fromEntries(fields.map((field) => [field, row[field]])))} as Doc
}
