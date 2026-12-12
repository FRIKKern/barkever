import {themeBoot, tokenCss} from '../styles/tokens.ts'

export const OFFLINE_TITLE = 'Barkever can’t open right now'
export const OFFLINE_TEXT = 'Its server didn’t answer. Changes saved on this device stay there until it does.'
export const TRY_AGAIN = 'Try again'

const style = `
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { display: grid; place-items: center; padding: var(--sp-4); font: var(--fs-base)/var(--lh-ui) var(--font-sans); color: var(--c-text); background: var(--c-bg); -webkit-font-smoothing: antialiased; }
main { width: min(var(--w-list), 100%); display: flex; flex-direction: column; gap: var(--sp-3); padding: var(--sp-5); border: 1px solid var(--c-border); border-radius: var(--r-l); background: var(--c-surface); }
.brand { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); font-weight: var(--fw-bold); }
.brand svg { width: var(--fs-l); height: var(--fs-l); fill: none; stroke: var(--c-accent); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
h1 { margin: 0; font-size: var(--fs-title-m); font-weight: var(--fw-bold); line-height: var(--lh-tight); }
p { margin: 0; font-size: var(--fs-m); color: var(--c-muted); }
button { align-self: flex-start; height: var(--h-control); padding: 0 var(--sp-3); border: 0; border-radius: var(--r-m); font: inherit; font-size: var(--fs-m); font-weight: var(--fw-medium); color: var(--c-on-accent); background: var(--c-accent); cursor: pointer; }
button:hover { filter: brightness(1.08); }
:focus-visible { outline: 2px solid var(--c-accent); outline-offset: 1px; }
`

export const offlinePage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Barkever · Can’t open</title>
<style>${tokenCss}${style}</style>
<script>${themeBoot}</script>
</head>
<body>
<main role="alert" data-testid="offline-page">
<div class="brand"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="5" r="2.2" /><circle cx="14" cy="4" r="1.8" /><circle cx="10" cy="14" r="2.6" /><path d="M6 6.2 8.8 11.7M12.6 5.3l-1.6 6.2M6.2 4.7l6-.5" /></svg>Barkever</div>
<h1>${OFFLINE_TITLE}</h1>
<p>${OFFLINE_TEXT}</p>
<button type="button" onclick="location.reload()" data-testid="try-again">${TRY_AGAIN}</button>
</main>
</body>
</html>
`
