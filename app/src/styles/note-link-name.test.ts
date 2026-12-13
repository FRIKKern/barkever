import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

// A note link (.wl) is named by the note's title. The ↗ painted before it is decorative (contrast.test.ts lets it
// fade for that reason), so it must not reach the accessible name: a screen reader would say "north east arrow" before
// every link, and a link found by its exact name ("Beacon timetable") would not be found. CSS alt text after "/" does
// that; a plain string in `content` is read out.
const css = readFileSync(new URL('editor.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

function contents(selector: string): string[] {
  const hits = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.split(',').some((s) => s.trim() === selector))
  if (hits.length === 0) throw new Error(`editor.css has no rule "${selector}"`)
  return hits.flatMap(([, , body]) => [...body.matchAll(/(?:^|;)\s*content\s*:\s*([^;]+)/g)].map((m) => m[1].trim()))
}

test('the ↗ before a note link is decorative: its last content declaration carries empty alt text', () => {
  const set = contents('.wl::before')
  assert.ok(set.length > 0, '.wl::before sets no content')
  assert.match(set.at(-1)!, /^"↗ "\s*\/\s*""$/, `.wl::before content is ${set.at(-1)}, which a screen reader reads as part of the link name`)
})
