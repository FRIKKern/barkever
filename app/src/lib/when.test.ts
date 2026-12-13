import assert from 'node:assert/strict'
import {test} from 'node:test'

process.env.TZ = 'Europe/Oslo'
const {when} = await import('./when.ts')

const at = (local: string) => new Date(`${local}+01:00`)

test('a note from 23:40 reads as a time until midnight and as Yesterday one minute after', () => {
  const edited = at('2026-12-11T23:40:00').toISOString()
  assert.equal(when(edited, at('2026-12-11T23:59:00')), '23:40')
  assert.equal(when(edited, at('2026-12-12T00:01:00')), 'Yesterday')
  assert.equal(when(edited, at('2026-12-13T00:01:00')), 'Fri')
  assert.equal(when(edited, at('2026-12-18T00:01:00')), '11 Dec')
})

test('the day is the reader’s local day, not the UTC day the note was stamped in', () => {
  const edited = '2026-12-11T23:30:00.000Z'
  assert.equal(when(edited, at('2026-12-12T10:00:00')), '00:30')
  assert.equal(when('2026-12-12T22:30:00.000Z', at('2026-12-12T22:00:00')), '23:30')
})

test('a note stamped tomorrow by a device whose clock runs ahead shows its date, not a time that reads as today', () => {
  assert.equal(when(at('2026-12-13T00:10:00').toISOString(), at('2026-12-12T23:50:00')), '13 Dec')
  assert.equal(when(at('2027-01-01T00:10:00').toISOString(), at('2026-12-31T23:50:00')), '1 Jan 2027')
})

test('a note from another year names the year, so last December is not this December', () => {
  assert.equal(when(at('2025-12-03T09:00:00').toISOString(), at('2026-12-12T09:00:00')), '3 Dec 2025')
  assert.equal(when(at('2026-12-03T09:00:00').toISOString(), at('2026-12-12T09:00:00')), '3 Dec')
  assert.equal(when(at('2026-12-31T22:00:00').toISOString(), at('2027-01-01T08:00:00')), 'Yesterday')
})

test('an unreadable stamp shows nothing', () => {
  assert.equal(when('', at('2026-12-12T09:00:00')), '')
  assert.equal(when('not a date', at('2026-12-12T09:00:00')), '')
})
