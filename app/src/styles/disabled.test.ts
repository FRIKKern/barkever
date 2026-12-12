import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {Window} from 'happy-dom'
import {tokenCss} from './tokens.ts'

const STYLES = new URL('.', import.meta.url)
const UI = new URL('../ui/', import.meta.url)
const appCss = [...readFileSync(new URL('app.css', STYLES), 'utf8').matchAll(/@import "\.\/([\w-]+\.css)"/g)]
  .map((m) => readFileSync(new URL(m[1], STYLES), 'utf8'))
  .join('\n')

type Case = {name: string; html: (disabled: string) => string; text: boolean}

// Every button the app can disable, in the place it sits. `text` is a label you read; the rest are glyphs.
const CASES: Case[] = [
  {name: 'AI Edit (editor bar)', text: true, html: (d) => `<div class="editor"><div class="bar"><div class="ed-actions"><button class="btn ai-btn" ${d}>✨ AI Edit</button></div></div></div>`},
  {name: 'Move to Trash (editor bar)', text: false, html: (d) => `<div class="editor"><div class="bar"><div class="ed-actions"><button class="icon-btn" ${d}>x</button></div></div></div>`},
  {name: 'Zoom in (map)', text: false, html: (d) => `<div class="map"><div class="bar map-bar"><div class="map-zoom"><button class="icon-btn" ${d}>+</button></div></div></div>`},
  {name: 'New note (sidebar)', text: true, html: (d) => `<aside class="sidebar"><button class="new-note" ${d}>New note</button></aside>`},
  {name: 'Today (sidebar)', text: true, html: (d) => `<aside class="sidebar"><nav class="side-scroll"><button class="si" ${d}>Today</button></nav></aside>`},
  {name: 'Signing in… (sign-in)', text: true, html: (d) => `<div class="sign-in"><div class="sign-card"><button class="sign-go" ${d}>Signing in…</button></div></div>`},
  {name: 'Use email and password (sign-in)', text: true, html: (d) => `<div class="sign-in"><div class="sign-card"><button class="sign-link" ${d}>Use email and password</button></div></div>`},
  {name: 'Empty Trash (Trash list)', text: true, html: (d) => `<div class="list"><div class="list-h"><b>Trash</b><button class="btn trash-empty" ${d}>Empty Trash</button></div></div>`},
]

type Rgb = [number, number, number, number]
type El = Parameters<Window['getComputedStyle']>[0]

function rgb(value: string): Rgb {
  const v = value.trim()
  if (v === '' || v === 'transparent' || v === 'none') return [0, 0, 0, 0]
  const hex = v.match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgb
  const fn = v.match(/^rgba?\(([^)]*)\)$/)
  if (fn) {
    const [r, g, b, a = '1'] = fn[1].split(/[\s,/]+/).filter(Boolean)
    return [+r, +g, +b, +a]
  }
  throw new Error(`cannot read colour ${JSON.stringify(v)}`)
}

const over = (top: Rgb, under: Rgb, alpha = top[3]): Rgb => [0, 1, 2].map((i) => top[i] * alpha + under[i] * (1 - alpha)).concat(1) as Rgb
const luminance = ([r, g, b]: Rgb) => {
  const [R, G, B] = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * R + 0.7152 * G + 0.0722 * B
}
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function mount(theme: 'light' | 'dark', html: string) {
  const window = new Window()
  const {document} = window
  document.documentElement.dataset.theme = theme
  document.head.innerHTML = `<style>${tokenCss}</style><style>${appCss}</style>`
  document.body.innerHTML = html
  const el = document.querySelector('button')!
  return {el, css: (node: El) => window.getComputedStyle(node)}
}

// What the eye gets: the label and the ground behind it, after the button's own background and opacity.
function seen(theme: 'light' | 'dark', html: string) {
  const {el, css} = mount(theme, html)
  let ground: Rgb = rgb(css(el.ownerDocument.body).backgroundColor)
  const chain: El[] = []
  for (let p = el.parentElement; p; p = p.parentElement) chain.unshift(p)
  for (const p of chain) {
    const bg = rgb(css(p).backgroundColor)
    if (bg[3] > 0) ground = over(bg, ground)
  }
  const style = css(el)
  const opacity = style.opacity === '' ? 1 : parseFloat(style.opacity)
  const own = rgb(style.backgroundColor)
  const face = own[3] > 0 ? over(own, ground) : ground
  const fg = over(rgb(style.color), face)
  return {
    fg: over(fg, ground, opacity),
    bg: over(face, ground, opacity),
    look: [style.color, style.backgroundColor, style.opacity, style.borderColor].join(' | '),
  }
}

const THEMES = ['light', 'dark'] as const

function unreadable(): string[] {
  return THEMES.flatMap((theme) =>
    CASES.flatMap(({name, html, text}) => {
      const {fg, bg} = seen(theme, html('disabled'))
      const ratio = contrast(fg, bg)
      return ratio < (text ? 4.5 : 3) ? [`${theme} ${name}: ${ratio.toFixed(2)}:1`] : []
    }),
  )
}

function lookEnabled(): string[] {
  return THEMES.flatMap((theme) => CASES.filter(({html}) => seen(theme, html('disabled')).look === seen(theme, html('')).look).map(({name}) => `${theme} ${name}`))
}

test('a disabled button keeps its label readable: 4.5:1 for words, 3:1 for glyphs, in light and dark', () => {
  assert.deepEqual(unreadable(), [])
})

test('a disabled button looks different from the same button when it works', () => {
  assert.deepEqual(lookEnabled(), [])
})

test('no disabled rule fades a button with opacity, which would drag its label below readable', () => {
  const faded = appCss.split('\n').filter((line) => /:disabled[^{]*\{[^}]*\bopacity:\s*0?\.\d/.test(line))
  assert.deepEqual(faded, [])
})

test('every button the app disables has a class this test checks', () => {
  const checked = new Set(CASES.flatMap(({html}) => [...html('').matchAll(/<button class="([^"]+)"/g)].flatMap((m) => m[1].split(' '))))
  const sources = (readdirSync(UI) as string[]).filter((f) => f.endsWith('.tsx'))
  const missing = sources.flatMap((f) =>
    [...readFileSync(new URL(f, UI), 'utf8').matchAll(/<button\b((?:=>|[^>])*?)\bdisabled=/gs)]
      .map((m) => m[1].match(/className=\{?[`"]([^`"$]*)/)?.[1].trim() ?? '')
      .filter((cls) => !cls.split(/\s+/).some((c) => checked.has(c)))
      .map((cls) => `${f}: <button className="${cls}">`),
  )
  assert.deepEqual(missing, [])
})
