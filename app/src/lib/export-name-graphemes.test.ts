import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fileNames} from './markdown-out.ts'

// fileNames cuts a long title to 100 code points and to what fits in 255 UTF-8 bytes. A cut that lands inside a
// character as it is drawn names the file with another character, so it backs up to where that character starts.
const a99 = 'a'.repeat(99)

test('a title cut to 100 code points never leaves half a flag, an emoji without its skin tone or ZWJ partner, or a letter without its accent', () => {
  assert.deepEqual(fileNames([`${a99}🇳🇴`, `${a99}👍🏽`, `${'a'.repeat(98)}👩‍💻`, `${'a'.repeat(96)}café`]), [
    `${a99}.md`,
    `${a99} 2.md`,
    `${'a'.repeat(98)}.md`,
    `${'a'.repeat(96)}caf.md`,
  ])
})

test('a title cut to the byte limit never splits an emoji from its skin tone', () => {
  const [name] = fileNames([`abcde${'👍🏽'.repeat(40)}`])
  assert.equal(name, `abcde${'👍🏽'.repeat(30)}.md`)
})

test('a title that is one character too long to fit whole is still cut, not named Untitled', () => {
  const [name] = fileNames([`e${'́'.repeat(150)}`])
  assert.equal(name, `e${'́'.repeat(99)}.md`)
})

test('titles that fit, or are cut between characters, keep their names', () => {
  assert.deepEqual(fileNames([`${a99}🚤z`, 'Øl på brygga 🇳🇴', `${a99}x🇳🇴`]), [`${a99}🚤.md`, 'Øl på brygga 🇳🇴.md', `${a99}x.md`])
})
