import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const app = fileURLToPath(new URL('../..', import.meta.url))
const render = `
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {UnreadableNotice} from './src/ui/UnreadableNote.tsx'
process.stdout.write(renderToStaticMarkup(createElement(UnreadableNotice)))
`

test('an unreadable note opens with a quiet read-only notice that its words stay unchanged on Barkpark, and nothing to type into', () => {
  const html = execFileSync('node_modules/.bin/tsx', ['--eval', render], {cwd: app, encoding: 'utf8', timeout: 60_000})
  assert.match(html, /^<div class="canvas-note" role="status" data-testid="unreadable">/)
  assert.equal(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), 'This note couldn’t be read. It is kept unchanged on Barkpark.')
  assert.doesNotMatch(html, /contenteditable|<textarea|<input/)
})

test('the editor locks exactly the controls whose writes would carry a malformed field', async () => {
  const {lockedIn} = await import('../replica/malformed.ts')
  const fields = ['title', 'tags', 'notebook', 'trashed', 'body']
  const locked = (unreadable: string[]) => fields.filter((field) => lockedIn({unreadable}, field))
  assert.deepEqual(locked([]), [])
  for (const field of fields) assert.deepEqual(locked([field]), [field])
  assert.deepEqual(locked(['_updatedAt']), [])
  for (const whole of ['by', 'links', 'conflicts']) assert.deepEqual(locked([whole]), fields)
  assert.deepEqual(fields.filter((field) => lockedIn({held: true}, field)), fields)
})
