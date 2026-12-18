import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bulkNotes} from '../../e2e/bulk.ts'
import {toNote, type BpNote} from './note-docs.ts'
import {find, prepare, terms, within} from './search.ts'
import {hitLine, type Block, type Note} from './model.ts'

const fixtures = readFileSync(new URL('../../../fixtures/notes.ndjson', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((d) => d._type === 'note').map((d) => toNote(d as BpNote))
const ids = (notes: Note[]) => notes.map((n) => n.id)
const titles = (q: string) => find(fixtures, q).notes.map((n) => n.title)

test('a word in the title or only in the body finds the note', () => {
  assert.ok(titles('sitemap').includes('Harbor redesign: sitemap'))
  assert.deepEqual(titles('carousel').sort(), ['Harbor redesign: wireframes', 'Weekly sync, week 41'])
  assert.deepEqual(titles('hydration'), ['Recipes: sourdough'])
})

test('every word must match, in any order, and a prefix matches as you type', () => {
  assert.equal(titles('sitemap harbor')[0], 'Harbor redesign: sitemap')
  assert.ok(titles('wirefr').includes('Harbor redesign: wireframes'))
  assert.deepEqual(titles('harbor xyzzy'), [])
})

test('one typo from five letters, two from nine, a swap counts as one, the first letter must hold', () => {
  assert.equal(titles('sourdoug')[0], 'Recipes: sourdough')
  assert.deepEqual(titles('hydraton'), ['Recipes: sourdough'])
  assert.deepEqual(titles('yhdration'), [])
  assert.deepEqual(titles('hdyration'), ['Recipes: sourdough'])
  assert.deepEqual(titles('hyrdation'), ['Recipes: sourdough'])
  assert.equal(titles('wierframes')[0], 'Harbor redesign: wireframes')
  assert.ok(titles('wirefarmse').includes('Harbor redesign: wireframes'))
  assert.deepEqual(titles('ydration'), ['Recipes: sourdough'])
  assert.deepEqual(titles('fsh'), [])
  assert.equal(within('kitten', 'sitting', 2), false)
  assert.equal(within('kitten', 'sitting', 3), true)
  assert.equal(within('abcd', 'abdc', 1), true)
})

test('exact title, exact body, typo in title, typo in body, then newest first', () => {
  const notes = [
    {...fixtures[0], id: 'body-new', title: 'Other', blocks: [{id: 'p', type: 'paragraph', content: [{type: 'text', value: 'quarry plans'}]}], tags: [], updatedAt: '2026-10-03'},
    {...fixtures[0], id: 'title-old', title: 'Quarry', blocks: [], tags: [], updatedAt: '2026-10-01'},
    {...fixtures[0], id: 'typo', title: 'Quary', blocks: [], tags: [], updatedAt: '2026-10-04'},
    {...fixtures[0], id: 'title-new', title: 'Quarry two', blocks: [], tags: [], updatedAt: '2026-10-02'},
  ]
  assert.deepEqual(ids(find(notes, 'quarry').notes), ['title-new', 'title-old', 'body-new', 'typo'])
  assert.deepEqual(ids(find(notes, 'quarr').notes), ['title-new', 'title-old', 'body-new', 'typo'])
  assert.deepEqual(ids(find(notes, 'qurry').notes), ['typo', 'title-new', 'title-old', 'body-new'])
})

test('a word only inside a code block or a quote finds the note', () => {
  const code = {...fixtures[0], id: 'code', title: 'Deploy', blocks: [{id: 'c', type: 'code', lang: 'sh', value: 'cd app\nnpx wrangler publish'} as Block], tags: []}
  const quote = {...fixtures[0], id: 'quote', title: 'Sayings', blocks: [{id: 'q', type: 'pullquote', content: [{type: 'text', value: 'Measure twice'}]}], tags: []}
  assert.deepEqual(ids(find([code, quote, ...fixtures], 'wrangler').notes), ['code'])
  assert.deepEqual(ids(find([code, quote, ...fixtures], 'measure twice').notes), ['quote'])
})

test('the words a typo matched are marked, so the list can highlight them', () => {
  const {marks} = find(fixtures, 'hyrdation')
  assert.deepEqual(marks, ['hyrdation', 'hydration'])
  assert.deepEqual(terms('#Harbor  Sitemap '), ['harbor', 'sitemap'])
})

test('an edited note is found by its new words; untouched notes keep their cached index', () => {
  const [a, b] = fixtures
  assert.deepEqual(ids(find([a, b], 'zebra').notes), [])
  const edited = {...a, title: 'Zebra crossing'}
  assert.deepEqual(ids(find([edited, b], 'zebra').notes), [a.id])
  assert.deepEqual(ids(find([edited, b], 'zebre').notes), [a.id])
  assert.deepEqual(ids(find([a, b], 'zebre').notes), [])
})

test('a fuzzy body hit is ranked by an actual title word, even if the body word is a substring of its title', () => {
  const notes = [
    {...fixtures[0], id: 'body', title: 'Aquarrying', blocks: [{id: 'p', type: 'paragraph', content: [{type: 'text', value: 'quarry'}]}], tags: [], updatedAt: '2026-10-02'},
    {...fixtures[0], id: 'title', title: 'Quarry', blocks: [], tags: [], updatedAt: '2026-10-01'},
  ]
  assert.deepEqual(ids(find(notes, 'qurry').notes), ['title', 'body'])
})

test('fuzzy marks keep combining characters in the indexed word', () => {
  const notes = [{...fixtures[0], title: 'Cafe\u0301teria', blocks: [], tags: []}]
  assert.deepEqual(find(notes, 'cafeteria'), {notes, marks: ['cafeteria', 'cafe\u0301teria']})
})

test('accents typed composed find, rank and mark notes stored decomposed, and the other way round', () => {
  const decomposed = {...fixtures[0], id: 'decomposed', title: 'Cafe\u0301 plans', blocks: [{id: 'p', type: 'paragraph', content: [{type: 'text', value: 'Re\u0301sume\u0301 draft'}]}], tags: [], updatedAt: '2026-10-02'}
  const composed = {...fixtures[0], id: 'composed', title: 'Caf\u00e9 menu', blocks: [], tags: [], updatedAt: '2026-10-01'}
  const notes = [decomposed, composed]
  assert.deepEqual(find(notes, 'caf\u00e9'), {notes, marks: ['caf\u00e9', 'cafe\u0301']})
  assert.deepEqual(ids(find(notes, 'CAFE\u0301').notes), ['decomposed', 'composed'])
  assert.deepEqual(ids(find(notes, 'r\u00e9sum\u00e9').notes), ['decomposed'])
  assert.deepEqual(find(notes, 'r\u00e9sum\u00e8').marks, ['r\u00e9sum\u00e8', 're\u0301sume\u0300', 're\u0301sume\u0301'])
})

test('a straight apostrophe finds, ranks and marks a note typeset with a curly one, and the other way round', () => {
  const said = (value: string): Block[] => [{id: 'p', type: 'paragraph', content: [{type: 'text', value}]}]
  const curly = {...fixtures[0], id: 'curly', title: 'Mum\u2019s birthday', blocks: said('Bring Dad\u2019s cake'), tags: [], updatedAt: '2026-10-02'}
  const plain = {...fixtures[0], id: 'plain', title: "Gran's garden", blocks: said('Mum and Gran'), tags: [], updatedAt: '2026-10-01'}
  const notes = [curly, plain]
  assert.deepEqual(ids(find(notes, "mum's birthday").notes), ['curly'])
  assert.deepEqual(ids(find(notes, "dad's cake").notes), ['curly'])
  assert.deepEqual(ids(find(notes, 'gran\u2019s').notes), ['plain'])
  assert.deepEqual(ids(find(notes, 'gran\u02bcs garden').notes), ['plain'])
  assert.deepEqual(terms('Mum\u2018s \u2019twas'), ["mum's", "'twas"])
  const {marks} = find(notes, "dad's")
  assert.ok(marks.includes("dad's") && marks.includes('dad\u2019s'), marks.join())
  assert.equal(hitLine(curly, marks, () => undefined), 'Bring Dad\u2019s cake')
})

test('an unfinished background index keeps its fuzzy marks out of a different search snapshot', (t) => {
  const pending: IdleRequestCallback[] = []
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback')
  Object.defineProperty(globalThis, 'requestIdleCallback', {configurable: true, value: (run: IdleRequestCallback) => pending.push(run)})
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'requestIdleCallback', descriptor)
    else Reflect.deleteProperty(globalThis, 'requestIdleCallback')
  })
  let calls = 0
  t.mock.method(performance, 'now', () => calls++ < 2 ? 0 : 8)
  const notes = [{...fixtures[0], title: 'Quarry', blocks: [], tags: []}]
  const incoming = {...notes[0], title: 'Querry'}
  assert.deepEqual(find(notes, 'qurry').marks, ['qurry', 'quarry'])
  prepare([incoming, notes[0]])
  pending.shift()!({didTimeout: false, timeRemaining: () => 8})
  assert.equal(pending.length, 1)
  assert.deepEqual(find(notes, 'qurry').marks, ['qurry', 'quarry'])
})

test('5,000 notes: the index builds once, then every query, typos included, runs inside the 150 ms budget', () => {
  const notes = [...fixtures, ...bulkNotes(5000 - fixtures.length).map((d) => toNote(d))]
  assert.equal(notes.length, 5000)
  const t0 = performance.now()
  find(notes, 'warm')
  const build = performance.now() - t0
  const queries = ['harbor', 'sourdough', 'garlik', 'wierframes', 'xyzzy', 'ta', 'harbor sitemap', 'bulk-alpha', 'stone', 'calm navigation']
  const median = (q: string) => {
    const ms = Array.from({length: 5}, () => {
      const t = performance.now()
      find(notes, q)
      return performance.now() - t
    }).sort((a, b) => a - b)
    return ms[2]
  }
  const ms = queries.map(median)
  const worst = Math.max(...ms)
  console.log(`search at 5,000 notes in node: index ${build.toFixed(0)} ms once; median per query ${queries.map((q, i) => `${q} ${ms[i].toFixed(1)}`).join(' · ')}`)
  assert.ok(worst < 150, `slowest query median ${worst.toFixed(1)} ms`)
})
