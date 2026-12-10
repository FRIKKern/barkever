let RES = { Q: parseQuery(""), hits: [] };
const STATE_NAMES = ["Start", "Winter", "Decisions", "No match", "Index error", "Still reading"];

function render() {
  document.documentElement.dataset.theme = S.theme;
  RES = search(S.q);
  if (!RES.hits.some((h) => h.n.id === S.sel)) S.sel = RES.hits[0]?.n.id ?? null;
  $("#index").innerHTML = indexPill();
  $("#banner").innerHTML = banner();
  $("#view").innerHTML = view();
  const sheet = $("#sheet");
  const open = narrow() && S.open && !!S.sel;
  sheet.hidden = !open;
  sheet.innerHTML = open ? renderPreview(RES) : "";
  $("#app").classList.toggle("sheet-open", open);
  $("#switcher").innerHTML = `<button class="on" tabindex="-1" aria-hidden="true">${S.state || "·"}</button><span class="rest">${STATE_NAMES.map((l, i) => `<button data-state="${i + 1}" title="${i + 1} · ${l}" aria-label="State ${i + 1}: ${l}">${i + 1}</button>`).join("")}</span>`;
}

function indexPill() {
  if (S.index === "error") return `<span class="pill err"><i></i>Meaning off</span>`;
  if (S.index === "building") return `<span class="pill busy"><i></i>Reading ${S.read} of ${D.notes.length}</span>`;
  return `<span class="pill ok"><i></i>${D.notes.length} notes understood</span>`;
}

function banner() {
  if (S.index === "error") return `<div class="banner err" role="alert"><span>Meaning search is off: the index on this Mac could not be read. Exact words still work.</span><button class="btn sm line" data-retry>Rebuild index</button></div>`;
  if (S.index === "building") return `<div class="banner warn" role="status"><span class="prog" aria-hidden="true"><i style="width:${Math.round((S.read / D.notes.length) * 100)}%"></i></span><span>Still reading your notes, ${S.read} of ${D.notes.length}. Exact words already cover all of them.</span></div>`;
  return "";
}

function view() {
  if (!RES.Q.words.length) return startView();
  if (!RES.hits.length) return emptyView();
  return `<section class="res">
    <div class="res-l" data-keep="res">${renderRing(RES, { off: S.index === "error" })}<div class="res-list">${renderHits(RES)}</div></div>
    ${narrow() ? "" : `<div class="res-r">${renderPreview(RES)}</div>`}
  </section>`;
}

const suggs = () => `<div class="suggs">${D.suggestions.map((s) => `<button class="sugg" data-sugg="${esc(s)}">${esc(s)}</button>`).join("")}</div>`;

function startView() {
  return `<section class="start">
    <svg class="start-art" viewBox="-200 -72 400 144" role="img" aria-label="A query in the middle, a note with the same word close by and a note with the same meaning a little further out">
      <circle class="guide" r="62"/><circle class="guide" r="34"/>
      <circle class="core" r="22"/><text class="core-t" x="0" y="4" text-anchor="middle">winter</text>
      <g class="dot ex" style="--hue:var(--h5)" transform="translate(-44 -14)"><circle class="mark" r="6"/></g>
      <text class="art-l" x="-56" y="-18" text-anchor="end"><tspan class="art-k">your words</tspan><tspan x="-56" dy="15">Winter tyres</tspan></text>
      <g class="dot mn" style="--hue:var(--h5)" transform="translate(54 30)"><circle class="mark" r="6"/></g>
      <text class="art-l" x="66" y="26"><tspan class="art-k">same meaning</tspan><tspan x="66" dy="15">Roses before frost</tspan></text>
    </svg>
    <h1>Ask in your own words</h1>
    <p>Notes that mean the same turn up, even without the same words.</p>
    ${suggs()}
    <p class="hint"><kbd>/</kbd> search · <kbd>↑</kbd><kbd>↓</kbd> results · <kbd>Esc</kbd> clear · <kbd>1</kbd>–<kbd>6</kbd> states</p>
  </section>`;
}

function emptyView() {
  const line = S.index === "error" ? "Meaning search is off, and no note has these exact words." : `Nothing close to “${esc(S.q.trim())}”. Try fewer or plainer words.`;
  return `<section class="start empty">
    <svg class="start-art small" viewBox="-80 -70 160 140" aria-hidden="true"><circle class="guide" r="62"/><circle class="guide" r="34"/><circle class="core" r="22"/></svg>
    <p class="empty-l">${line}</p>
    ${suggs()}
  </section>`;
}
