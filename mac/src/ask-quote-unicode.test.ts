import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {checked, type AskNote} from './ai/ask.ts'

const ACUTE = '́'
const composed = 'We meet at the café on Monday.'
const decomposed = `We meet at the cafe${ACUTE} on Monday.`
const answer = (id: string, quote: string) => ({found: true, answer: 'We meet at the café [1].', citations: [{id, quote}]})

test('a quote matches its note whether the note or the quote has composed or decomposed accents', () => {
  const notes: AskNote[] = [
    {id: 'nfd', title: `Cafe${ACUTE} plan`, text: decomposed},
    {id: 'nfc', title: 'Café plan', text: composed},
  ]
  for (const [id, quote] of [
    ['nfd', composed],
    ['nfd', 'Café plan'],
    ['nfc', decomposed],
    ['nfc', `Cafe${ACUTE} plan`],
  ])
    assert.deepEqual(checked(answer(id, quote), notes), answer(id, quote), `${id}: ${quote}`)
})

test('a quote that drops an accent from its note is not in the note', () => {
  const notes: AskNote[] = [{id: 'nfd', title: 'Plan', text: decomposed}]
  for (const quote of ['We meet at the cafe', 'We meet at the cafe on Monday.']) assert.throws(() => checked(answer('nfd', quote), notes), /not in note nfd/, quote)
})

test('a quote too short to stand alone stays too short when its accents are decomposed', () => {
  const notes: AskNote[] = [{id: 'cv', title: 'Plan', text: 'Résumé sent today.'}]
  for (const quote of ['Résumé', `Re${ACUTE}sume${ACUTE}`]) assert.throws(() => checked(answer('cv', quote), notes), /not in note cv/, quote)
  assert.deepEqual(checked(answer('cv', `Re${ACUTE}sume${ACUTE} sent`), notes), answer('cv', `Re${ACUTE}sume${ACUTE} sent`))
})

test('the same quote composed and decomposed is cited twice', () => {
  const notes: AskNote[] = [{id: 'nfc', title: 'Plan', text: composed}]
  const twice = {found: true, answer: 'We meet at the café [1][2].', citations: [{id: 'nfc', quote: composed}, {id: 'nfc', quote: decomposed}]}
  assert.throws(() => checked(twice, notes), /cites the same quote twice/)
})

test('a quote never starts or ends inside a word that runs on through combining marks', () => {
  const notes: AskNote[] = [{id: 'hi', title: 'पढ़ाई', text: 'मैंने किताबें पढ़ीं और लौटा दीं।'}]
  const hindi = (quote: string) => ({found: true, answer: 'किताबें पढ़ी गईं [1]।', citations: [{id: 'hi', quote}]})
  for (const quote of ['मैंने किताबें', 'किताबें पढ़ीं', 'पढ़ीं और लौटा']) assert.deepEqual(checked(hindi(quote), notes), hindi(quote), quote)
  for (const quote of ['मैंने किताब', 'ताबें पढ़ीं', 'किताबें पढ़']) assert.throws(() => checked(hindi(quote), notes), /not in note hi/, quote)
})
