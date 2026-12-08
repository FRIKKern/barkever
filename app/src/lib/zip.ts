const TABLE = Array.from({length: 256}, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const b of data) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const UTF8_NAMES = 0x0800
const MAX_16 = 0xffff
const MAX_32 = 0xffffffff
const END_SIZE = 22

function dosTime(d: Date) {
  const year = d.getFullYear()
  if (!Number.isFinite(year)) throw new RangeError('Invalid ZIP timestamp')
  if (year < 1980) d = new Date(1980, 0, 1)
  else if (year > 2107) d = new Date(2107, 11, 31, 23, 59, 58)
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return {time, date}
}

type Entry = {name: string; data: Uint8Array}

export function zip(files: Entry[], at = new Date()): Uint8Array<ArrayBuffer> {
  if (files.length >= MAX_16) throw new RangeError('Too many entries for a ZIP archive')
  const {time, date} = dosTime(at)
  const utf8 = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  let size = 0
  for (const f of files) {
    if (/[:\\\x00-\x1f\x7f\uD800-\uDFFF]/u.test(f.name) || f.name.split('/').some((part) => !part || /[. ]$/.test(part))) throw new RangeError('Invalid ZIP entry name')
    const name = utf8.encode(f.name)
    if (name.length > MAX_16) throw new RangeError('ZIP entry name is too long')
    const next = offset + 30 + name.length + f.data.length
    size += 46 + name.length
    if (next + size + END_SIZE > MAX_32) throw new RangeError('ZIP archive is too large')
    const crc = crc32(f.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, UTF8_NAMES, true)
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, f.data.length, true)
    local.setUint32(22, f.data.length, true)
    local.setUint16(26, name.length, true)
    const head = new DataView(new ArrayBuffer(46))
    head.setUint32(0, 0x02014b50, true)
    head.setUint16(4, 20, true)
    head.setUint16(6, 20, true)
    head.setUint16(8, UTF8_NAMES, true)
    head.setUint16(12, time, true)
    head.setUint16(14, date, true)
    head.setUint32(16, crc, true)
    head.setUint32(20, f.data.length, true)
    head.setUint32(24, f.data.length, true)
    head.setUint16(28, name.length, true)
    head.setUint32(42, offset, true)
    parts.push(new Uint8Array(local.buffer), name, f.data)
    central.push(new Uint8Array(head.buffer), name)
    offset = next
  }
  const end = new DataView(new ArrayBuffer(END_SIZE))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(offset + size + END_SIZE)
  all.reduce((at, p) => (out.set(p, at), at + p.length), 0)
  return out
}
