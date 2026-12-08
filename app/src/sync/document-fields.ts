import {isListType} from '../lib/model'
import type {DocType} from '../replica/note'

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

const inlines = (value: unknown, allowNumericText = false) => arrayOf(value, (entry) => inline(entry, allowNumericText))
const blocks = (value: unknown) => arrayOf(value, block)
const body = (value: unknown) => isRecord(value) && blocks(value.blocks)

function inline(value: unknown, allowNumericText = false): boolean {
  return isRecord(value) && nonemptyString(value.type)
    && (optional(value.value, isString)
      || (allowNumericText && value.type === 'text' && typeof value.value === 'number' && Number.isFinite(value.value)))
    && optionalStrings(value.text, value.docId, value.target, value.alias)
    && (value.children === undefined || inlines(value.children, allowNumericText))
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
  if (isString(item)) return recordsIn(decodeListItem(item), (entry) => inline(entry, true))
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

const conflict = (value: unknown) => isRecord(value) && nonemptyString(value._key) && isString(value.at) && strings(value.clash)
  && optionalStrings(value.title, value.by) && optional(value.body, body) && optional(value.tags, strings) && optional(value.notebook, ref)

export function validDocumentFields(doc: Record<string, unknown>, type: DocType): boolean {
  if (!optionalStrings(doc._updatedAt)) return false
  if (type === 'notebook') return optionalStrings(doc.name) && optional(doc.parent, ref)
  return optionalStrings(doc.title, doc.by, doc.trashed)
    && optional(doc.notebook, ref) && optional(doc.tags, strings) && optional(doc.body, body)
    && optional(doc.links, (links) => arrayOf(links, ref)) && optional(doc.conflicts, (conflicts) => arrayOf(conflicts, conflict))
}
