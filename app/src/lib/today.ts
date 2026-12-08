import {emptyParagraph, holdsNothing, type Note} from './model.ts'
import type {NoteDoc} from '../replica/note.ts'
import type {Shelf} from './notebooks.ts'

export type Day = {id: string; title: string; notebook: string; blockId: string}
type Where = {locale?: string; timeZone?: string}

const DAY_ID = /^note-day-(\d{4}-\d{2}-\d{2})$/

function dateIn(id: string): string | undefined {
  const key = DAY_ID.exec(id)?.[1]
  if (!key) return undefined
  const at = new Date(`${key}T12:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === key ? key : undefined
}

export function dayKey(at: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export const dayTitle = (key: string, locale?: string) =>
  new Intl.DateTimeFormat(locale, {timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'}).format(new Date(`${key}T12:00:00Z`))

export const dayId = (key: string) => `note-day-${key}`

const named = (shelf: Shelf, name: string) => [...shelf.byId.values()].find((nb) => nb.name.trim().toLowerCase() === name)?.id

export function today(at: Date, shelf: Shelf, {locale, timeZone}: Where = {}): Day | null {
  const notebook = named(shelf, 'daily') ?? named(shelf, 'inbox') ?? shelf.roots[0]?.id
  if (!notebook) return null
  const key = dayKey(at, timeZone)
  const id = dayId(key)
  return {id, title: dayTitle(key, locale), notebook, blockId: `${id}-p0`}
}

export function untouchedDay(n: Note, locale?: string): boolean {
  const key = dateIn(n.id)
  return !!key && !n.tags.length && !n.links.length && n.title === dayTitle(key, locale) && n.blocks.every(holdsNothing)
}

export function dayStart(id: string): NoteDoc | null {
  const key = dateIn(id)
  return key ? {_id: id, _type: 'note', title: dayTitle(key), tags: [], links: [], body: {blocks: [emptyParagraph(`${id}-p0`)]}} : null
}
