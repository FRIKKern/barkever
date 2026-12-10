function renderHits(res) {
  const { hits, Q } = res;
  const ex = hits.filter((h) => h.exact).length;
  return `<div class="sum">
      <div class="sum-top"><span class="sum-n">${hits.length}</span><span class="sum-t">notes close to “${esc(S.q.trim())}”</span></div>
      <span class="split" aria-hidden="true"><i class="ex" style="flex:${ex}"></i><i class="mn" style="flex:${hits.length - ex}"></i></span>
      <span class="sum-k"><b>${ex}</b> share your words · <b>${hits.length - ex}</b> by meaning only</span>
    </div>
    <ol class="hits" aria-label="Results">${hits.map((h) => hitRow(h, Q)).join("")}</ol>`;
}

function hitRow(h, Q) {
  const nb = nbById[h.n.nb];
  const pct = Math.round(h.score * 100);
  const quote = h.p.i === 0 ? h.n.passages[1] ?? "" : h.p.text;
  const on = S.sel === h.n.id;
  return `<li><button class="hit ${on ? "on" : ""}" data-pick="${h.n.id}" aria-current="${on}">
    <span class="meter" aria-hidden="true"><i style="height:${S.index === "error" ? 0 : pct}%"></i></span>
    <span class="hit-main">
      <span class="hit-t">${marked(h.n.title, Q)}</span>
      <span class="hit-s"><i class="nbdot" style="--hue:var(--h${nb.hue})"></i>${esc(nb.name)}${S.index === "error" ? "" : ` · ${pct}%`} · <span class="kind ${h.exact ? "ex" : "mn"}">${h.exact ? "your words" : "meaning"}</span></span>
      <span class="hit-q">${marked(quote, Q)}</span>
    </span></button></li>`;
}
