import type {Block, Conflict} from '../lib/model.ts'

export type Ref = {_ref: string; _key?: string; _type?: string}
export type Body = {blocks: Block[]}
export type Raw = Record<string, unknown>

export type NoteDoc = {
  _id: string
  _type: 'note'
  _rev?: string
  _updatedAt?: string
  title?: string
  notebook?: Ref
  tags?: string[]
  body?: Body
  links?: Ref[]
  conflicts?: Conflict[]
  by?: string
  trashed?: string
  _typed?: string[]
  _raw?: Raw
  _rawBody?: unknown
}
export type NotebookDoc = {_id: string; _type: 'notebook'; _rev?: string; name?: string; parent?: Ref; _raw?: Raw}
export type Doc = NoteDoc | NotebookDoc
export type DocType = Doc['_type']
export type Row = {id: string; rev?: string}

export const NOTE_FIELDS = ['title', 'notebook', 'tags', 'body', 'links', 'conflicts', 'trashed'] as const
const STORED = [...NOTE_FIELDS, 'by'] as const

export const bare = (id: string) => id.replace(/^drafts\./, '')

export function fromServer(doc: Record<string, unknown>): Doc {
  const {_id, _type, _rev, _updatedAt} = doc ?? {}
  if (typeof _id !== 'string' || !bare(_id) || (_type !== 'note' && _type !== 'notebook')
    || (_rev !== undefined && (typeof _rev !== 'string' || !_rev))) throw new Error('Barkpark returned an invalid document')
  const keys = _type === 'note' ? STORED : (['name', 'parent'] as const)
  const out: Record<string, unknown> = {_id: bare(_id), _type, _rev, _updatedAt}
  for (const k of keys) if (doc[k] !== undefined) out[k] = doc[k]
  return out as Doc
}

type Kept = {_raw?: Raw; _rawBody?: unknown} | null | undefined

export const rawOf = (note: Kept): Raw | undefined => note?._raw ?? (note?._rawBody === undefined ? undefined : {body: note._rawBody})

export const malformedIn = (note: Kept) => Object.keys(rawOf(note) ?? {})

export function withRaw<T extends NoteDoc>(note: T, raw: Raw | undefined): T {
  const {_raw: _, _rawBody: __, ...rest} = note
  return (raw ? {...rest, _raw: raw} : rest) as T
}

export const content = (note: NoteDoc) => Object.fromEntries(STORED.filter((f) => note[f] !== undefined).map((f) => [f, note[f]]))

export const toRow = (note: NoteDoc): Row => ({id: note._id, rev: note._rev})
