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

const inlines = (value: unknown) => arrayOf(value, inline)
const blocks = (value: unknown) => arrayOf(value, block)
const body = (value: unknown) => isRecord(value) && blocks(value.blocks)

const inlineFields = (value: Record<string, unknown>) => nonemptyString(value.type)
  && optionalStrings(value.value, value.text, value.docId, value.target, value.alias)

function inline(value: unknown): boolean {
  return isRecord(value) && inlineFields(value) && optional(value.children, inlines)
}

function listInline(value: Record<string, unknown>): boolean {
  return inlineFields(value) && recordsIn(value.children, listInline)
}

function listItem(value: unknown): boolean {
  if (Array.isArray(value)) return recordsIn(value, listInline)
  return !isRecord(value) || (optionalStrings(value.text) && recordsIn(value.content, listInline)
    && recordsIn(value.children, (child) => optional(child.id, nonemptyString) && blockFields(child, true)))
}

function block(value: unknown): boolean {
  return isRecord(value) && nonemptyString(value.id) && nonemptyString(value.type) && blockFields(value)
}

function blockFields(value: Record<string, unknown>, nested = false): boolean {
  const list = isString(value.type) && isListType(value.type)
  return optionalStrings(value.text, value.caption, value.lang, value.src, value.alt)
    && optional(value.level, Number.isFinite)
    && (nested || list ? recordsIn(value.content, listInline) : optional(value.content, inlines))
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
