function renderPreview(res) {
  const h = res.hits.find((x) => x.n.id === S.sel);
  if (!h) return `<div class="pv-empty">Pick a note to see why it’s here.</div>`;
  const nb = nbById[h.n.nb];
  const br = bridges(h, res.Q).filter((b) => b.same || S.index !== "error");
  return `<article class="pv" aria-label="${esc(h.n.title)}">
    ${narrow() ? `<button class="btn back" data-back>‹ Results</button>` : ""}
    <div class="pv-nb"><i class="nbdot" style="--hue:var(--h${nb.hue})"></i>${esc(nb.name)}</div>
    <h2 class="pv-t">${marked(h.n.title, res.Q)}</h2>
    <div class="why"><span class="why-l">Why it’s here</span>${br.map((b) => `<span class="bridge ${b.same ? "ex" : "mn"}"><b>${esc(b.q)}</b><span class="eq">${b.same ? "=" : "≈"}</span><b>${esc(b.t)}</b></span>`).join("")}</div>
    <div class="pv-body">${h.n.passages.slice(1).map((t, i) => `<p class="${i + 1 === h.p.i ? "best" : ""}">${marked(t, res.Q)}</p>`).join("")}</div>
    <div class="pv-tags">${h.n.tags.map((t) => `<span class="tag-chip">#${esc(t)}</span>`).join("")}</div>
  </article>`;
}
