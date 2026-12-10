const RING_R = 150;
function ringPos(h, hits) {
  const nbs = D.notebooks.length;
  const idx = D.notebooks.findIndex((b) => b.id === h.n.nb);
  const mates = hits.filter((x) => x.n.nb === h.n.nb);
  const k = mates.indexOf(h);
  const r = 44 + Math.min(1, (1 - h.score) / 0.65) ** 0.8 * (RING_R - 46);
  const a = (-90 + (idx * 360) / nbs) * (Math.PI / 180) + ((k - (mates.length - 1) / 2) * 22) / r;
  return [Math.cos(a) * r, Math.sin(a) * r];
}

function renderRing(res, { off = false } = {}) {
  const { hits, Q } = res;
  const label = Q.words.join(" ") || "your words";
  const short = label.length > 11 ? label.slice(0, 10) + "…" : label;
  const used = new Set(hits.map((h) => h.n.nb));
  const sectors = D.notebooks.map((b, i) => {
    if (!used.has(b.id)) return "";
    const a = (-90 + (i * 360) / D.notebooks.length) * (Math.PI / 180);
    const x = Math.cos(a) * (RING_R + 14), y = Math.sin(a) * (RING_R + 14);
    const anchor = Math.abs(x) < 20 ? "middle" : x > 0 ? "start" : "end";
    return `<text class="sector" x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}">${esc(b.name)}</text>`;
  }).join("");
  const dots = off ? "" : hits.map((h) => {
    const [x, y] = ringPos(h, hits);
    const on = S.sel === h.n.id;
    const pct = Math.round(h.score * 100);
    return `<g class="dot ${h.exact ? "ex" : "mn"} ${on ? "on" : ""}" style="--hue:var(--h${nbById[h.n.nb].hue})" data-pick="${h.n.id}" tabindex="0" role="button" aria-label="${esc(h.n.title)}, ${pct}% close${h.exact ? ", shares your words" : ", same meaning"}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
      <title>${esc(h.n.title)} · ${pct}%</title><circle class="halo" r="13"/><circle class="mark" r="${on ? 8 : 6.5}"/></g>`;
  }).join("");
  const sel = hits.find((h) => h.n.id === S.sel);
  let tag = "";
  if (sel && !off) {
    const [x, y] = ringPos(sel, hits);
    const t = sel.n.title.length > 26 ? sel.n.title.slice(0, 25) + "…" : sel.n.title;
    tag = `<text class="tag" x="${x.toFixed(1)}" y="${(y + (y > 0 ? 24 : -16)).toFixed(1)}" text-anchor="middle">${esc(t)}</text>`;
  }
  return `<figure class="ring ${off ? "off" : ""}">
    <svg viewBox="-215 -185 430 370" role="img" aria-label="${hits.length} notes placed by how close they are to “${esc(label)}”">
      <circle class="guide" r="${RING_R}"/><circle class="guide" r="${RING_R * 0.66}"/><circle class="guide" r="${RING_R * 0.33}"/>
      <text class="ring-l" x="0" y="${-RING_R * 0.33 + 12}" text-anchor="middle">close</text>
      <text class="ring-l" x="0" y="${-RING_R + 12}" text-anchor="middle">loosely related</text>
      ${sectors}${dots}
      <circle class="core" r="30"/><text class="core-t" x="0" y="4" text-anchor="middle">${off ? "off" : esc(short)}</text>${tag}
    </svg>
    <figcaption>${off ? "The map needs the meaning index." : `<span class="k ex"><i></i>Shares your words</span><span class="k mn"><i></i>Same meaning only</span>`}</figcaption>
  </figure>`;
}
