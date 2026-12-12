import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import tokens from '../../../design/tokens.json' with {type: 'json'}
import {toCss, tokenCss, type Tokens} from './tokens.ts'

const SRC = new URL('..', import.meta.url).pathname
const files = (readdirSync(SRC, {recursive: true}) as string[]).filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith('.test.ts'))
const read = (f: string) => readFileSync(join(SRC, f), 'utf8')

const COLOUR = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|color-mix)\(|:\s*(white|black|red|green|blue|gray|grey)\b/i
const BIG_PX = /(?<![\w.-])(?:[4-9]|\d{2,})(?:\.\d+)?px/

function rawStyle(file: string, text: string): string[] {
  const css = file.endsWith('.css')
  return text.split('\n').flatMap((line, i) => {
    const where = `${file}:${i + 1}`
    const hits = []
    if (COLOUR.test(line.replace(/url\([^)]*\)/g, ''))) hits.push(`${where} raw colour`)
    if (css && !line.trim().startsWith('@media') && BIG_PX.test(line)) hits.push(`${where} raw px`)
    return hits
  })
}

test('light lives on :root; dark follows the system unless light is picked, and data-theme=dark forces it', () => {
  const css = toCss({type: {'fs-s': '12px'}, light: {'c-bg': '#fff'}, dark: {'c-bg': '#000'}} as Tokens)
  assert.match(css, /^:root \{ --fs-s: 12px; --c-bg: #fff; color-scheme: light; \}/)
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{ :root:not\(\[data-theme="light"\]\) \{ --c-bg: #000; color-scheme: dark; \} \}/)
  assert.match(css, /:root\[data-theme="dark"\] \{ --c-bg: #000; color-scheme: dark; \}/)
})

test('light and dark name the same colours, and every token reaches the CSS', () => {
  assert.deepEqual(Object.keys(tokens.light).sort(), Object.keys(tokens.dark).sort())
  for (const group of Object.values(tokens)) for (const k of Object.keys(group)) assert.ok(tokenCss.includes(`--${k}:`), k)
})

test('the guard catches raw colours and big px values', () => {
  assert.equal(rawStyle('a.css', '.x { color: #fff; }').length, 1)
  assert.equal(rawStyle('a.css', '.x { box-shadow: 0 0 2px rgba(0,0,0,.1); }').length, 1)
  assert.equal(rawStyle('a.css', '.x { background: white; }').length, 1)
  assert.equal(rawStyle('a.css', '.x { padding: 12px; }').length, 1)
  assert.equal(rawStyle('a.tsx', "<i style={{color: '#3a62b5'}} />").length, 1)
  assert.deepEqual(rawStyle('a.css', '.x { border: 1px solid var(--c-border); padding: var(--sp-2); }'), [])
  assert.deepEqual(rawStyle('a.css', '@media (max-width: 700px) {'), [])
})

test('app styles and components use tokens only: no raw colours, no px beyond hairlines', () => {
  const hits = files.filter((f) => f !== 'styles/tokens.ts').flatMap((f) => rawStyle(f, read(f)))
  assert.deepEqual(hits, [])
})

test('every var(--…) the app reads is a token or a canvas variable the app sets', () => {
  const all = files.map(read).join('\n')
  const defined = new Set([...Object.values(tokens).flatMap((g) => Object.keys(g)), ...[...all.matchAll(/--([\w-]+):/g)].map((m) => m[1])])
  const used = new Set([...all.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]))
  assert.deepEqual([...used].filter((v) => !v.endsWith('-') && !defined.has(v)), [])
})

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const GROUNDS = ['c-bg', 'c-sidebar', 'c-list', 'c-surface', 'c-rail', 'c-raised', 'c-hover', 'c-select', 'c-accent-soft', 'c-warn-bg']
const TEXT = ['c-text', 'c-text-2', 'c-muted', 'c-accent']
const NON_TEXT = ['c-accent', 'c-faint', 'c-edge', 'c-switch-off', 'c-switch-on']
const TEXT_PAIRS: [string, string][] = [
  ...TEXT.flatMap((fg) => GROUNDS.map((bg): [string, string] => [fg, bg])),
  ...(['warn', 'del', 'add'] as const).flatMap((k): [string, string][] => [[`c-${k}-fg`, `c-${k}-bg`], [`c-${k}-fg`, 'c-surface']]),
  ['c-on-accent', 'c-accent'],
  ['c-text', 'c-mark'],
  ['c-surface', 'c-text'],
]
const NON_TEXT_PAIRS: [string, string][] = [
  ...NON_TEXT.flatMap((fg) => GROUNDS.map((bg): [string, string] => [fg, bg])),
  ['c-knob', 'c-switch-off'],
  ['c-knob', 'c-switch-on'],
  ['c-ok', 'c-sidebar'],
]

function shortfalls(pairs: [string, string][], min: number): string[] {
  return (['light', 'dark'] as const).flatMap((theme) => {
    const g: Record<string, string> = tokens[theme]
    return pairs.filter(([fg, bg]) => contrast(g[fg], g[bg]) < min).map(([fg, bg]) => `${theme} ${fg} on ${bg}: ${contrast(g[fg], g[bg]).toFixed(2)}`)
  })
}

test('contrast follows WCAG: black on white is 21, equal colours are 1', () => {
  assert.equal(contrast('#000000', '#ffffff'), 21)
  assert.equal(contrast('#7d8089', '#7d8089'), 1)
  assert.ok(contrast('#7d8089', '#f6f6f4') < 4.5)
})

test('text tokens reach 4.5:1 on every ground they sit on, in light and dark', () => {
  assert.deepEqual(shortfalls(TEXT_PAIRS, 4.5), [])
})

test('focus ring, checkbox borders, graph edges and the AI switch reach 3:1, in light and dark', () => {
  assert.deepEqual(shortfalls(NON_TEXT_PAIRS, 3), [])
})

test('placeholders are text: each one uses a text token', () => {
  const used = files.filter((f) => f.endsWith('.css')).flatMap((f) => [...read(f).matchAll(/::placeholder\s*\{[^}]*color:\s*var\(--([\w-]+)\)/g)].map((m) => `${f} ${m[1]}`))
  assert.ok(used.length > 0)
  assert.deepEqual(used.filter((u) => !TEXT.includes(u.split(' ')[1])), [])
})

test('no text lane is faded with opacity, so muted labels keep their contrast', () => {
  const faded = files.filter((f) => f.endsWith('.css')).flatMap((f) => read(f).split('\n').filter((line) => /^\.(kb-|g-edge)[^{]*\{[^}]*\bopacity:\s*\.\d/.test(line)).map((line) => `${f}: ${line.trim()}`))
  assert.deepEqual(faded, [])
})

test('search hits on the mark ground use the text colour, so a hit inside a muted snippet stays readable', () => {
  const rule = read('styles/base.css').match(/^mark\s*\{[^}]*\}/m)?.[0] ?? ''
  assert.match(rule, /background:\s*var\(--c-mark\)/)
  assert.match(rule, /[^-]color:\s*var\(--c-text\)/)
})
