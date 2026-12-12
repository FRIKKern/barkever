import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {errorParts} from '../lib/error-parts.ts'
import {CLAUDE_INSTALL, CLAUDE_SIGN_IN, CODEX_SIGN_IN, NONE} from '../../../mac/src/ai/messages.mjs'

const app = fileURLToPath(new URL('../..', import.meta.url))
const shown = (error: string) =>
  execFileSync('node_modules/.bin/tsx', ['--eval', `
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {ErrorText} from './src/ui/ErrorText.tsx'
process.stdout.write(renderToStaticMarkup(createElement(ErrorText, {error: ${JSON.stringify(error)}})))
`], {cwd: app, encoding: 'utf8', timeout: 60_000})
const text = (html: string) => html.replace(/<button[^>]*>.*?<\/button>/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"')

test('with no CLI installed the AI panel shows the install command on its own line with a Copy button', () => {
  const html = shown(NONE)
  assert.equal(text(html), NONE.replaceAll('`', ''))
  const commands = [...html.matchAll(/<code class="cmd"[^>]*>([^<]*)<\/code>/g)].map((m) => text(m[1]))
  assert.deepEqual(commands, [CLAUDE_INSTALL, 'claude', 'codex login'])
  const copies = [...html.matchAll(/<button[^>]*aria-label="([^"]*)"[^>]*>Copy<\/button>/g)].map((m) => text(m[1]))
  assert.deepEqual(copies, [`Copy ${CLAUDE_INSTALL}`, 'Copy codex login'])
  assert.match(html, /<button type="button"/)
})

test('a CLI that is installed but signed out shows the one command to run', () => {
  for (const [error, command] of [[CLAUDE_SIGN_IN, 'claude'], [CODEX_SIGN_IN, 'codex login']]) {
    const html = shown(error)
    assert.equal(text(html), error.replaceAll('`', ''))
    assert.deepEqual([...html.matchAll(/<code class="cmd"[^>]*>([^<]*)<\/code>/g)].map((m) => m[1]), [command])
  }
})

test('an error without commands stays plain text', () => {
  assert.deepEqual(errorParts('claude: fake claude: not signed in · codex: boom'), [{text: 'claude: fake claude: not signed in · codex: boom'}])
  assert.equal(shown('Today’s AI budget is used up. It starts again tomorrow.'), '<span>Today’s AI budget is used up. It starts again tomorrow.</span>')
})
