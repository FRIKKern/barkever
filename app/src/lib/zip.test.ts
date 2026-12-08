import {test} from 'node:test'
import assert from 'node:assert/strict'
import {crc32, zip} from './zip.ts'

const bytes = (s: string) => new TextEncoder().encode(s)

function entries(z: Uint8Array) {
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength)
  const end = z.length - 22
  assert.equal(v.getUint32(end, true), 0x06054b50)
  const count = v.getUint16(end + 10, true)
  let at = v.getUint32(end + 16, true)
  const centralStart = at
  let nextLocal = 0
  assert.equal(v.getUint16(end + 8, true), count)
  assert.equal(v.getUint32(end + 12, true), end - centralStart)
  const out = []
  for (let k = 0; k < count; k++) {
    assert.equal(v.getUint32(at, true), 0x02014b50)
    const nameLen = v.getUint16(at + 28, true)
    const local = v.getUint32(at + 42, true)
    assert.equal(local, nextLocal)
    assert.equal(v.getUint32(local, true), 0x04034b50)
    const size = v.getUint32(local + 18, true)
    const localName = v.getUint16(local + 26, true)
    const name = z.slice(at + 46, at + 46 + nameLen)
    const data = z.slice(local + 30 + localName, local + 30 + localName + size)
    const crc = v.getUint32(at + 16, true)
    assert.equal(v.getUint16(local + 6, true), v.getUint16(at + 8, true))
    assert.equal(v.getUint16(local + 8, true), v.getUint16(at + 10, true))
    assert.equal(v.getUint32(local + 14, true), crc)
    assert.equal(v.getUint32(local + 22, true), size)
    assert.equal(v.getUint32(at + 20, true), size)
    assert.equal(v.getUint32(at + 24, true), size)
    assert.equal(localName, nameLen)
    assert.deepEqual(z.slice(local + 30, local + 30 + localName), name)
    out.push({
      name: new TextDecoder('utf-8', {fatal: true}).decode(name),
      flags: v.getUint16(at + 8, true),
      method: v.getUint16(at + 10, true),
      crc,
      data: new TextDecoder().decode(data),
      sum: crc32(data),
    })
    nextLocal += 30 + localName + size
    at += 46 + nameLen
  }
  assert.equal(at, end)
  assert.equal(nextLocal, centralStart)
  return out
}

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(bytes('123456789')), 0xcbf43926)
  assert.equal(crc32(new Uint8Array()), 0)
})

test('a zip holds every file stored, named in UTF-8, with its CRC', () => {
  const files = [
    {name: 'Plan.md', data: bytes('# Plan\n')},
    {name: 'Øl på brygga 🚤.md', data: bytes('# Øl\n\nskål\n')},
    {name: 'Empty.md', data: new Uint8Array()},
  ]
  const got = entries(zip(files, new Date(2026, 10, 18, 12, 30, 10)))
  assert.deepEqual(
    got.map((e) => [e.name, e.data, e.method, e.flags & 0x0800]),
    files.map((f) => [f.name, new TextDecoder().decode(f.data), 0, 0x0800]),
  )
  for (const e of got) assert.equal(e.crc, e.sum)
})

test('an empty zip is just the end record', () => {
  assert.equal(zip([]).length, 22)
})

test('ZIP lengths count UTF-8 bytes and reject values that need ZIP64 or a wider name length', () => {
  const name = `${'é'.repeat(32767)}x`
  const file = {name, data: bytes('')}
  assert.equal(entries(zip([file]))[0].name, name)
  assert.throws(() => zip([{...file, name: `${name}é`}]), RangeError)
  assert.throws(() => zip(Array(0xffff).fill({...file, name: 'board.md'})), RangeError)
  const fileOfSize = (length: number) => ({
    name: 'a',
    data: Object.defineProperties(bytes(''), {
      length: {value: length},
      [Symbol.iterator]: {value: () => { throw new Error('Fixture payload read') }},
    }),
  })
  const limit = 0xffffffff - (30 + 1 + 46 + 1 + 22)
  assert.throws(() => zip([fileOfSize(limit)]), /Fixture payload read/)
  assert.throws(() => zip([fileOfSize(limit + 1)]), {name: 'RangeError', message: 'ZIP archive is too large'})
})

test('ZIP entry names stay within the archive root', () => {
  for (const name of ['', '.', '../board.md', 'notes/../board.md', '/board.md', 'C:/board.md', 'notes\\board.md', 'notes//board.md', 'notes/./board.md', 'notes/.. /board.md', 'zero\u0000.md', 'bad\ud800.md']) {
    assert.throws(() => zip([{name, data: bytes('')}]), RangeError, name)
  }
  assert.equal(entries(zip([{name: 'notes/board.md', data: bytes('')}]))[0].name, 'notes/board.md')
})

test('dates outside the DOS range land on the nearest representable timestamp', () => {
  const headerTime = (at: Date) => {
    const z = zip([{name: 'board.md', data: bytes('')}], at)
    const v = new DataView(z.buffer)
    const central = v.getUint32(z.length - 6, true)
    const time = v.getUint32(10, true)
    assert.equal(v.getUint32(central + 12, true), time)
    return time
  }
  assert.equal(headerTime(new Date(1979, 11, 31, 12)), headerTime(new Date(1980, 0, 1)))
  assert.equal(headerTime(new Date(2108, 0, 1)), headerTime(new Date(2107, 11, 31, 23, 59, 58)))
  assert.equal(headerTime(new Date(1980, 0, 2, 0, 0, 2)), 0x00220001)
  assert.equal(headerTime(new Date(2107, 0, 1, 0, 0, 2)), 0xfe210001)
  assert.throws(() => headerTime(new Date(NaN)), RangeError)
})
