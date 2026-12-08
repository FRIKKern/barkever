import {isListType} from '../lib/model'
import type {DocType} from '../replica/note'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const nonemptyString = (value: unknown): value is string => isString(value) && value.length > 0
const isBoolean = (value: unknown) => typeof value === 'boolean'
const optional = (value: unknown, valid: (value: unknown) => boolean) => value == null || valid(value)
const optionalStrings = (...values: unknown[]) => values.every((value) => optional(value, isString))
const arrayOf = (value: unknown, valid: (value: unknown) => boolean) => Array.isArray(value) && value.every(valid)
const strings = (value: unknown) => arrayOf(value, isString)
const ref = (value: unknown) => isRecord(value) && nonemptyString(value._ref) && optionalStrings(value._type, value._key)

const inlines = (value: unknown) => arrayOf(value, inline)
const blocks = (value: unknown) => arrayOf(value, block)
const body = (value: unknown) => isRecord(value) && blocks(value.blocks)

function inline(value: unknown): boolean {
  return isRecord(value) && nonemptyString(value.type)
    && optionalStrings(value.value, value.text, value.docId, value.target, value.alias)
    && optional(value.children, inlines)
}

function listItem(value: unknown): boolean {
  return isString(value) || inlines(value) || (isRecord(value) && optionalStrings(value.text)
    && optional(value.content, inlines) && optional(value.checked, isBoolean) && optional(value.children, blocks))
}

function block(value: unknown): boolean {
  return isRecord(value) && nonemptyString(value.id) && nonemptyString(value.type)
    && optionalStrings(value.text, value.caption, value.lang, value.src, value.alt)
    && optional(value.level, Number.isFinite) && optional(value.content, inlines)
    && optional(value.width, dimension) && optional(value.height, dimension)
    && (!isListType(value.type) || (optional(value.items, (items) => arrayOf(items, listItem))
      && optional(value.task, isBoolean) && optional(value.ordered, isBoolean) && optional(value.start, Number.isFinite)))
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
