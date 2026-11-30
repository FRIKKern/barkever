import {blockText, type Note} from './model.ts'
import {find, newest} from './search.ts'
import type {EditReply, EditRequest} from './ai-edit.ts'

export type AskNote = {id: string; title: string; text: string}
export type Citation = {id: string; quote: string}
export type Asked = {found: boolean; answer: string; citations: Citation[]; provider: string; model: string; tokens: number; costUsd: number | null; read: number}
export type AskReply = Asked | {error: string}
type Bridge = {ask(req: {question: string; notes: AskNote[]}): Promise<AskReply>; edit(req: EditRequest): Promise<EditReply>; setAi(on: boolean): Promise<void>}

export const bridge = () => (globalThis as {barkever?: Bridge}).barkever

export const ASK_NOTES = 8
export const NOTE_CHARS = 6000

const STOP = new Set(
  (
    'the and for are was were what when where which who whom why how did does our you your his her its their with from that this have has had ' +
    'not but can will would should about into over than then them they there these those been any all some just also only very more most ' +
    'som det den har var hva når hvor hvem hvorfor hvordan med fra til ikke men kan vil skal blir ble jeg dere han hun meg oss deg seg ' +
    'sin sitt sine min mitt mine vår vårt våre hadde'
  ).split(' '),
)

const shouted = (w: string) => w.length === 2 && w === w.toUpperCase() && w !== w.toLowerCase()

export const askWords = (question: string) =>
  [...new Set((question.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 || shouted(w)).map((w) => w.toLowerCase()))].filter((w) => !STOP.has(w))

export const noteText = (n: Note) => n.blocks.map(blockText).join('\n')

export function pickNotes(notes: Note[], question: string): Note[] {
  const hits = askWords(question).map((w) => find(notes, w).notes)
  const score = (n: Note) => hits.reduce((s, h) => s + (h.includes(n) ? 1 / h.length : 0), 0)
  return [...new Set(hits.flat())]
    .map((n) => ({n, score: score(n)}))
    .sort((a, b) => b.score - a.score || newest(a.n, b.n))
    .slice(0, ASK_NOTES)
    .map((h) => h.n)
}

export const asked = (n: Note): AskNote => ({id: n.id, title: n.title, text: noteText(n).slice(0, NOTE_CHARS)})

export type Part = {cite: number} | {text: string}

export const parts = (answer: string): Part[] => answer.split(/\[(\d+)\]/).map((text, i) => (i % 2 ? {cite: Number(text)} : {text}))
