import {useSyncExternalStore} from 'react'
import {useQueryClient, type QueryClient} from '@tanstack/react-query'
import {refresh} from '../lib/library'
import {readImport, type Picked} from '../lib/markdown-import'
import {fileNames, toMarkdown} from '../lib/markdown-out'
import {emptyParagraph, type Note} from '../lib/model'
import {landing, sameTag, type Search} from '../lib/scope'
import {zip} from '../lib/zip'
import {createNote, editBody, editTitle} from '../replica/local'
import {outOfRoom} from './made'
import type {World} from './world'

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], {type}))
  const a = Object.assign(document.createElement('a'), {href: url, download: name})
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const markdownOf = (n: Note, w: World) => toMarkdown(n, {title: w.links.title, notebook: w.shelf.path(n.notebook).join(' / ')})

export const exportNote = (n: Note, w: World) => download(fileNames([n.title])[0], markdownOf(n, w), 'text/markdown;charset=utf-8')

export function exportNotebook(nb: string, w: World, save = download): string | null {
  const name = w.shelf.byId.get(nb)?.name ?? 'Notebook'
  const scope = w.shelf.scope(nb)
  const notes = w.lib.notes.filter((n) => n.notebook && scope.includes(n.notebook))
  if (!notes.length) return `${name} has no notes yet, so there is nothing to export.`
  try {
    const names = fileNames(notes.map((n) => n.title))
    const utf8 = new TextEncoder()
    const data = zip(notes.map((n, i) => ({name: names[i], data: utf8.encode(markdownOf(n, w))})))
    save(fileNames([name])[0].replace(/\.md$/, '.zip'), data, 'application/zip')
    return null
  } catch (e) {
    return `Couldn’t export ${name}: ${e instanceof RangeError ? 'it is too big for one file here, so export the notebooks inside it one at a time.' : 'this browser would not make the file. Try again.'}`
  }
}

const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`

const picked = (f: File): Picked => ({name: f.name, size: f.size, bytes: async () => new Uint8Array(await f.arrayBuffer())})

export type Came = {name: string; came: 'in' | 'partly' | 'not'; why?: string; id?: string}
export type Writer = {create: typeof createNote; title: typeof editTitle; body: typeof editBody; refresh: (ids: string[]) => Promise<void>}
export type Importing = {busy: number; files: Came[]; nowhere: boolean; stopped: string | null; exported: string | null}

const IDLE: Importing = {busy: 0, files: [], nowhere: false, stopped: null, exported: null}
let now = IDLE
const watchers = new Set<() => void>()
const change = (next: (x: Importing) => Importing) => {
  now = next(now)
  for (const w of watchers) w()
}
const watch = (w: () => void) => (watchers.add(w), () => void watchers.delete(w))

const notSaved = (e: unknown) => (outOfRoom(e) ? 'this device is out of storage space' : 'this device could not save it')

async function importFiles(files: File[], w: World, s: Search, write: Writer, came: Came[]): Promise<boolean> {
  const spot = landing(s, w.shelf)
  if (!spot) return false
  const {ready, skip} = await readImport(files.map(picked), w.lib.notes, () => `note-${crypto.randomUUID()}`)
  came.push(...skip.map((x): Came => ({name: x.name, came: 'not', why: x.why})))
  for (const r of ready) {
    const tags = [...spot.tags, ...r.tags].filter((t, k, all) => all.findIndex((x) => sameTag(x, t)) === k)
    const first = `${r.id}-p0`
    try {
      await write.create({id: r.id, notebook: spot.notebook, tags, blockId: first})
    } catch (e) {
      came.push({name: r.name, came: 'not', why: notSaved(e)})
      continue
    }
    try {
      if (r.title) await write.title(r.id, '', r.title)
      if (r.blocks.length) await write.body(r.id, [emptyParagraph(first)], r.blocks)
      came.push({name: r.name, came: 'in', id: r.id})
    } catch (e) {
      came.push({name: r.name, came: 'partly', why: notSaved(e), id: r.id})
    }
  }
  return true
}

export function startImport(files: File[], w: World, s: Search, write: Writer) {
  if (!files.length) return
  const came: Came[] = []
  const done = (landed: Partial<Importing>) => {
    change((x) => ({...x, ...landed, busy: x.busy - files.length, files: [...x.files, ...came]}))
    const ids = came.flatMap((c) => (c.id ? [c.id] : []))
    if (ids.length) void write.refresh(ids).catch(() => {})
  }
  change((x) => ({...x, busy: x.busy + files.length}))
  void importFiles(files, w, s, write, came).then(
    (placed) => done(placed ? {} : {nowhere: true}),
    (e: unknown) => done({stopped: notSaved(e)}),
  )
}

const WHY: Record<string, string> = {
  'not Markdown': 'only .md, .markdown and .txt files can be imported',
  'not text': 'it is not UTF-8 text; save it as UTF-8 and import it again',
  'could not be read': 'its layout, such as lists nested very deep, cannot be kept in a note',
  'could not be opened': 'it could not be opened; it may have moved or changed after you picked it',
}

const reason = (why = '') => WHY[why] ?? why.replace(/^over (\d+) KB$/, 'it is larger than $1 KB, the most one note can hold')

const fileLine = (c: Came) =>
  c.came === 'partly'
    ? `${c.name} came in, but some of its text may not have saved yet: ${reason(c.why)}. Open it to check.`
    : `${c.name} was not imported: ${reason(c.why)}.`

export function importLines(x: Importing): {head: string | null; files: string[]} {
  const landed = x.files.filter((c) => c.came !== 'not').length
  const missed = x.files.filter((c) => c.came === 'not').length
  const files = x.files.filter((c) => c.came !== 'in').map(fileLine)
  const parts = [
    x.busy > 0 && `Importing ${plural(x.busy, 'file')}…`,
    x.nowhere && 'Make a notebook first, then import.',
    x.stopped && `Import stopped before it finished: ${x.stopped}. Files not listed here may not have come in.`,
    x.files.length > 0 && (landed ? `Imported ${plural(landed, 'note')}${missed ? `; ${plural(missed, 'file')} not imported` : ''}.` : `${plural(missed, 'file')} not imported.`),
  ].filter((p): p is string => !!p)
  return {head: parts.length ? parts.join(' ') : null, files}
}

export const writer = (qc: QueryClient): Writer => ({create: createNote, title: editTitle, body: editBody, refresh: (ids) => refresh(qc, ids)})

export function useImport(w: World, s: Search, write?: Writer) {
  const qc = useQueryClient()
  const state = useSyncExternalStore(watch, () => now, () => IDLE)
  return {
    state,
    start: (files: File[]) => startImport(files, w, s, write ?? writer(qc)),
    clear: () => change((x) => ({...IDLE, busy: x.busy, exported: x.exported})),
    exportNotebook: (nb: string) => {
      const said = exportNotebook(nb, w)
      change((x) => ({...x, exported: said}))
    },
    clearExport: () => change((x) => ({...x, exported: null})),
  }
}

export type Import = ReturnType<typeof useImport>
