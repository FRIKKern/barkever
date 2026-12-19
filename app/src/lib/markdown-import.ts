import {validate} from 'portable-doc/packages/validate/index.js'
import {decodeText, fromMarkdown, resolveLinks, sortFiles} from './markdown-in.ts'
import {UNTITLED, type Block, type Note} from './model.ts'
import {straight} from './search.ts'

export type Picked = {name: string; size: number; bytes: () => Promise<Uint8Array>}
export type Ready = {id: string; name: string; title: string; tags: string[]; blocks: Block[]}
export type Skipped = {name: string; why: string}

// Export names untitled notes Untitled.md, Untitled 2.md, Untitled 3.md (fileNames in markdown-out.ts) with no title
// heading, so each of those names reads back as no title.
const UNTITLED_NAME = new RegExp(`^${UNTITLED}(?: [1-9]\\d*)?$`)

const stem = (name: string) => {
  const s = name.replace(/\.[^.]+$/, '').trim()
  return UNTITLED_NAME.test(s) ? '' : s
}

// Composed, so a link typed with é finds a title stored with e + U+0301 (as macOS file names often are), and the other way round.
// Straightened as search, the palette and the link picker read titles, so [[Mum's birthday]] finds Mum’s birthday.
// Each run of spaces, tabs or no-break spaces is one space, as the link picker reads it, so [[Boat plan]] finds Boat  plan.
const key = (title: string) => straight(title.trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFC'))

export async function readImport(files: Picked[], notes: Note[], newId: () => string): Promise<{ready: Ready[]; skip: Skipped[]}> {
  const {take, skip} = sortFiles(files)
  const ready: Ready[] = []
  for (const f of take) {
    const bytes = await f.bytes().catch(() => null)
    if (!bytes) {
      skip.push({name: f.name, why: 'could not be opened'})
      continue
    }
    const text = decodeText(bytes)
    if (text === null) {
      skip.push({name: f.name, why: 'not text'})
      continue
    }
    const id = newId()
    let n = 0
    const parsed = fromMarkdown(text, {fallback: stem(f.name), id: () => `${id}-m${++n}`, resolve: () => undefined})
    if (!validate({blocks: parsed.blocks}).ok) {
      skip.push({name: f.name, why: 'could not be read'})
      continue
    }
    ready.push({id, name: f.name, ...parsed})
  }
  const known = new Map(notes.filter((n) => n.title.trim()).map((n) => [key(n.title), n.id]))
  for (const r of ready) if (r.title.trim()) known.set(key(r.title), r.id)
  const resolve = (t: string) => known.get(key(t))
  return {ready: ready.map((r) => ({...r, blocks: resolveLinks(r.blocks, resolve)})), skip}
}
