import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Window} from 'happy-dom'
import tokens from '../../../design/tokens.json' with {type: 'json'}
import {tokenCss} from './tokens.ts'

// happy-dom has no layout, so this places the bubble the way a browser does from the computed
// rules: the sidebar is var(--w-sidebar) wide above 700px (shell.css) and 100% - var(--sp-7) as the
// drawer at or below it (mobile.css), with a 1px right border; the foot fills it, and Sign out is
// its last item, so the button's right edge is the foot's right padding in from the foot's edge.
const css = ['base.css', 'sidebar.css', 'sign-out.css'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')
const px = (v: string) => Number(v.replace(/px$/, ''))
const sidebarWidth = (viewport: number) => (viewport > 700 ? px(tokens.size['w-sidebar']) : viewport - px(tokens.space['sp-7'])) - 1

// Turns a computed length such as "min(256px, calc(100% - 2 * 8px))" into px, with % of `whole`.
function length(value: string, whole: number): number {
  const sum = value
    .replace(/(-?[\d.]+)%/g, (_, n) => String((Number(n) * whole) / 100))
    .replace(/(-?[\d.]+)px/g, '$1')
    .replace(/\bmin\(/g, 'Math.min(')
    .replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bcalc\(/g, '(')
  assert.match(sum.replace(/Math\.(min|max)/g, ''), /^[\d.\s+\-*/(),]+$/, `cannot read the length ${value}`)
  return Function(`return ${sum}`)() as number
}

// The long "you may still be signed in" line is wider than any max-width, so the bubble takes its max-width.
function bubble(viewport: number) {
  const {document} = new Window({width: viewport, height: 800})
  document.head.innerHTML = `<style>${tokenCss}</style><style>${css}</style>`
  document.body.innerHTML = '<aside class="sidebar"><div class="side-foot"><span>Synced</span><form class="sign-out"><button class="icon-btn"></button><span class="sign-out-said">Couldn’t reach Barkever</span></form></div></aside>'
  const style = (selector: string) => document.defaultView!.getComputedStyle(document.querySelector(selector)!)
  const placed = (selector: string) => !['', 'static'].includes(style(selector).position)
  const foot = sidebarWidth(viewport)
  const buttonRight = foot - px(style('.side-foot').paddingRight)
  const box = placed('.sign-out')
    ? {left: buttonRight - px(style('.icon-btn').width), right: buttonRight}
    : placed('.side-foot')
      ? {left: 0, right: foot}
      : {left: 0, right: viewport}
  const said = style('.sign-out-said')
  const right = box.right - length(said.right, box.right - box.left)
  const left = right - length(said.maxWidth, box.right - box.left)
  return {left, right}
}

for (const viewport of [1280, 390]) {
  test(`the “Still signed in” bubble stays inside the viewport at ${viewport}px (WCAG 1.4.10)`, () => {
    const {left, right} = bubble(viewport)
    assert.equal(left >= 0, true, `left edge at ${left}px`)
    assert.equal(right <= viewport, true, `right edge at ${right}px`)
  })
}

test('the bubble’s right edge stays in line with the Sign out button', () => {
  for (const viewport of [1280, 390]) {
    const {right} = bubble(viewport)
    const button = sidebarWidth(viewport) - px(tokens.space['sp-2'])
    assert.equal(String(right), String(button), `${viewport}px`)
  }
})
