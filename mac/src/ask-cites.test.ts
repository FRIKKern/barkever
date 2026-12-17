import {strict as assert} from 'node:assert'
import {join} from 'node:path'
import {test} from 'node:test'
import {ask, type AskNote, type Asked} from './ai/ask.ts'
import {budget} from './ai/budget.ts'
import {claude} from './ai/claude.ts'
import {codex} from './ai/codex.ts'
import {fakeBin, testDir} from './ai/fakes.ts'
import {childEnv} from './ai/provider.ts'
import type {FakeBehavior} from '../test/fake-bin.mjs'

// P5 #19: every answer Ask returns cites the notes it used. These tests run the real ask()
// against the fake CLIs and check each returned answer with a checker of their own, so a
// change to checked() in ask.ts cannot quietly weaken what they prove.

const NOTES: AskNote[] = [
  {id: 'fx-note-1', title: 'Harbor redesign: wireframes', text: 'Three wireframe rounds. Round two dropped the carousel.'},
  {id: 'fx-note-2', title: 'Weekly sync, week 41', text: 'Harbor is on track.\nDecision: drop the carousel.'},
  {id: 'fx-note-3', title: 'Book the dentist', text: 'Before the end of the month.'},
]
const carousel = {question: 'What did we decide about the carousel?', notes: NOTES}
const WIREFRAMES = {id: 'fx-note-1', quote: 'Round two dropped the carousel.'}
const SYNC = {id: 'fx-note-2', quote: 'Decision: drop the carousel.'}

const run = (behavior: FakeBehavior) => {
  const fake = fakeBin(behavior)
  const env = childEnv({...process.env, HOME: fake.home, CODEX_HOME: '', CLAUDE_CONFIG_DIR: ''}, `${fake.dir}:${process.env.PATH}`)
  const providers = [claude(join(fake.dir, 'claude')), codex(join(fake.dir, 'codex'))]
  return {fake, answer: () => ask(carousel, {providers, budget: budget(join(testDir('barkever-budget-'), 'budget.json'), 1e9), env})}
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

function citesTheNotesItUsed(a: Asked, notes: AskNote[]) {
  const sent = new Map(notes.map((n) => [n.id, n]))
  assert.equal(a.found, true)
  assert.ok(a.citations.length > 0, 'a found answer cites at least one note')
  assert.equal(new Set(a.citations.map((c) => `${c.id}\n${squash(c.quote)}`)).size, a.citations.length, 'no quote is cited twice')
  assert.match(a.answer.replace(/\[\d+\]/g, ''), /[\p{L}\p{N}]/u, 'the answer says something besides its markers')
  for (const c of a.citations) {
    assert.deepEqual(Object.keys(c).sort(), ['id', 'quote'], 'a citation carries only the note id and the quote')
    const note = sent.get(c.id)
    assert.ok(note, `citation ${c.id} names a note that was sent`)
    assert.ok(squash(c.quote).length > 0, `citation ${c.id} quotes something`)
    assert.ok([note.title, note.text].some((field) => squash(field).includes(squash(c.quote))), `“${c.quote}” is copied from ${c.id}`)
  }
  const marks = [...a.answer.matchAll(/\[(\d+)\]/g)].map(([, n]) => Number(n))
  assert.deepEqual([...new Set(marks)].sort((x, y) => x - y), a.citations.map((_, i) => i + 1), 'the answer marks every citation, and only those')
  for (const sentence of a.answer.split(/(?<=[.!?])\s+/).filter((s) => s.trim())) assert.match(sentence, /\[\d+\]/, `“${sentence}” cites a note`)
}

test('P5 #19: every answer Ask returns cites, sentence by sentence, the notes it quotes', async (t) => {
  const twoSentences = {found: true, answer: 'We agreed to drop the carousel [1]. Round two removed it [2].', citations: [SYNC, WIREFRAMES]}
  const cases: [string, FakeBehavior, string, string[]][] = [
    ['claude answers', {}, 'claude', ['claude']],
    ['claude answers in two sentences', {claude: {reply: twoSentences}}, 'claude', ['claude']],
    ['claude fails, codex answers', {claude: 'fail'}, 'codex', ['claude', 'codex']],
    ['claude adds a made-up title and note to a citation', {claude: {reply: {found: true, answer: 'Dropped [1].', citations: [{...SYNC, title: 'Made-up title', note: 'fx-note-9'}]}}}, 'claude', ['claude']],
    ['claude leaves a sentence uncited, codex answers', {claude: {reply: {...twoSentences, answer: 'We agreed to drop the carousel [1]. Round two removed it.', citations: [SYNC]}}, codex: {reply: twoSentences}}, 'codex', ['claude', 'codex']],
  ]
  for (const [name, behavior, provider, clis] of cases)
    await t.test(name, async () => {
      const {fake, answer} = run(behavior)
      const a = await answer()
      assert.equal(a.provider, provider)
      citesTheNotesItUsed(a, NOTES)
      assert.deepEqual(fake.calls().map((c) => c.cli), clis)
    })
})

test('P5 #19: an answer that does not cite the notes it used never reaches the user', async (t) => {
  const uncited: [string, unknown][] = [
    ['no marker at all', {found: true, answer: 'The carousel was dropped.', citations: [SYNC]}],
    ['no citations', {found: true, answer: 'The carousel was dropped.', citations: []}],
    ['a sentence without a marker', {found: true, answer: 'We agreed to drop the carousel [1]. Round two removed it.', citations: [SYNC]}],
    ['a source it used but did not mark', {found: true, answer: 'Round two dropped the carousel [1].', citations: [WIREFRAMES, SYNC]}],
    ['a marker with no citation behind it', {found: true, answer: 'The carousel was dropped [2].', citations: [SYNC]}],
    ['a quote that is not in the note', {found: true, answer: 'The carousel was dropped [1].', citations: [{id: 'fx-note-2', quote: 'We dropped the carousel in May.'}]}],
    ['a note that was never sent', {found: true, answer: 'The carousel was dropped [1].', citations: [{id: 'fx-note-9', quote: 'Decision: drop the carousel.'}]}],
    ['the same quote cited twice', {found: true, answer: 'We dropped the carousel [1]. It is gone [2].', citations: [SYNC, SYNC]}],
    ['the same quote twice in other spacing and case', {found: true, answer: 'We dropped the carousel [1][2].', citations: [SYNC, {id: 'fx-note-2', quote: 'decision:  DROP the\ncarousel.'}]}],
    ['markers and no words', {found: true, answer: '[1].', citations: [SYNC]}],
    ['a quote from another note', {found: true, answer: 'The carousel was dropped [1].', citations: [{id: 'fx-note-3', quote: 'Decision: drop the carousel.'}]}],
  ]
  for (const [name, reply] of uncited)
    await t.test(name, async () => {
      const {fake, answer} = run({claude: {reply}, codex: {reply}})
      await assert.rejects(answer(), (e: Error) => /claude/.test(e.message) && /codex/.test(e.message))
      assert.deepEqual(fake.calls().map((c) => c.cli), ['claude', 'codex'])
    })
})
