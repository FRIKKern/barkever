import {test} from 'node:test'
import assert from 'node:assert/strict'
import {HEARD, SETTLE_MS, syncTeller, type Sync} from '../lib/sync-heard.ts'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const app = fileURLToPath(new URL('../..', import.meta.url))
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const STATUSES = ['saved', 'saving', 'offline', 'unreachable', 'refused', 'unchecked', 'unsaved']

const markup = (statuses: string[], testid?: string): string[] =>
  JSON.parse(execFileSync('node_modules/.bin/tsx', ['--eval', `
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {SaveLabel} from './src/ui/SaveLabel.tsx'
process.stdout.write(JSON.stringify(${JSON.stringify(statuses)}.map((status) => renderToStaticMarkup(createElement(SaveLabel, {status, testid: ${JSON.stringify(testid)}})))))
`], {cwd: app, encoding: 'utf8', timeout: 60_000}))
const shown = (status: string, testid?: string) => markup([status], testid)[0]
// The text a screen reader is told about: what sits inside the label's live region.
const live = (html: string) => {
  const m = [...html.matchAll(/role="status"[^>]*>([^<]*)/g)]
  assert.equal(m.length, 1, `one live region in ${html}`)
  return m[0][1]
}

const region = (source: string, open: string) => {
  const start = source.indexOf(open)
  assert.ok(start >= 0, open)
  let depth = 0
  for (const m of source.slice(start).matchAll(/<(\/?)div\b/g)) if ((depth += m[1] ? -1 : 1) === 0) return source.slice(start, start + m.index)
  return source.slice(start)
}
const rule = (css: string, selector: string) => css.match(new RegExp(`^\\s*${selector.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? ''

test('every save status shows what happened to your words, and each one the sync line does not say is a polite live status', () => {
  const all = markup(STATUSES)
  const words = all.map((html, i) => {
    assert.match(html, new RegExp(`^<span class="saved ${STATUSES[i]}"><span role="status" aria-live="polite">[^<]*</span>[^<]*</span>$`))
    return html.replace(/<[^>]+>/g, '')
  })
  assert.deepEqual(words, ['Saved', 'Saving…', 'Offline · saved on this device', 'Saved on this device', 'Saved on this device', 'Can’t check saves on this device', 'Couldn’t save on this device'])
  // Said by the label: everything but offline, can't-reach and no access, which SyncHeard says.
  assert.deepEqual(all.map(live), ['Saved', 'Saving…', '', '', '', 'Can’t check saves on this device', 'Couldn’t save on this device'])
  assert.match(shown('unsaved', 'save-status'), /^<span class="saved unsaved" data-testid="save-status">/)
})

// WCAG 4.1.3: going offline was said twice, once by the label ("Offline · saved on this device", at once) and once by
// SyncHeard ("Offline. Changes stay on this device until you reconnect.", after SETTLE_MS). Now only SyncHeard says it.
test('going offline, or losing Barkpark, changes exactly one live region: the sync line says it, the label only shows it', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const [saved, offline, unreachable, refused] = markup(['saved', 'offline', 'unreachable', 'refused'])
  for (const [away, label, words] of [['offline', offline, HEARD.offline], ['unreachable', unreachable, HEARD.unreachable], ['refused', refused, HEARD.refused]] as const) {
    let sync = ''
    const tell = syncTeller({reach: 'online', localCopy: false, pending: 0}, (text) => (sync = text))
    const before = [live(saved), sync]
    tell.see({reach: away, localCopy: false, pending: 0} as Sync)
    t.mock.timers.tick(SETTLE_MS)
    const after = [live(label), sync]
    tell.stop()
    // A live region is heard when it gains text; one that only empties is not.
    const heard = after.filter((text, i) => text !== before[i] && text !== '')
    assert.deepEqual(heard, [words], `${away}: only the sync line is heard`)
    assert.notEqual(label.replace(/<[^>]+>/g, ''), '', `${away}: the label still shows its words`)
  }
})

test('Saving… and Saved are still said by the label, also when you come back online', () => {
  const [saving, saved, offline] = markup(['saving', 'saved', 'offline'])
  assert.equal(live(saving), 'Saving…')
  assert.equal(live(saved), 'Saved')
  assert.equal(live(offline), '')
  // offline -> saved gains text in the label's region, so it is said, as before.
  assert.notEqual(live(saved), live(offline))
})

test('at 390 px the header that stays on screen carries the live save status, not only the bar the phone hides', () => {
  const editor = read('ui/Editor.tsx')
  assert.match(rule(read('styles/mobile.css'), '.app .ed-bar, .app .rail-bar .icon-btn'), /display:\s*none/)
  assert.match(region(editor, '<div className="mhead">'), /<SaveLabel status=\{status\} \/>/)
  assert.match(region(editor, '<div className="ed-actions">'), /<SaveLabel status=\{status\} testid="save-status" \/>/)
  assert.doesNotMatch(editor, /className=\{`saved /)
})

test('Couldn’t save and Can’t check stand out from Saved in both themes, and no .saved rule names a status that never happens', () => {
  const css = read('styles/editor.css')
  const named = [...css.matchAll(/\.saved\.([\w-]+)/g)].map((m) => m[1])
  assert.deepEqual(named.filter((n) => !STATUSES.includes(n)), [])
  assert.match(rule(css, '.saved.unsaved'), /color:\s*var\(--c-del-fg\)/)
  assert.match(rule(css, '.saved.unchecked'), /color:\s*var\(--c-warn-fg\)/)
  assert.match(rule(css, '.saved'), /color:\s*var\(--c-muted\)/)
})

test('at 390 px a long notebook name in Back shortens with an ellipsis, so the save status keeps one line and stays in view', () => {
  const css = read('styles/mobile.css')
  assert.match(read('ui/Editor.tsx'), /<span className="back-t">\{scopeName\(back\.to, w\.shelf\)\}<\/span>/)
  const back = rule(css, '.mhead .back-t')
  for (const want of [/min-width:\s*0/, /overflow:\s*hidden/, /text-overflow:\s*ellipsis/]) assert.match(back, want)
  const saved = rule(css, '.mhead .saved')
  for (const want of [/flex:\s*none/, /white-space:\s*nowrap/]) assert.match(saved, want)
})
