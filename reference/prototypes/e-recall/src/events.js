function pick(id, { open = narrow(), from = "hit" } = {}) {
  S.sel = id;
  S.open = open;
  render();
  const target = S.open ? $("#sheet .back") : $(`.${from}[data-pick="${id}"]`);
  target?.focus();
  $(`.hit[data-pick="${id}"]`)?.scrollIntoView({ block: "nearest" });
}

function closeSheet() {
  const id = S.sel;
  S.open = false;
  render();
  $(`.hit[data-pick="${id}"]`)?.focus();
}

function setQuery(q) {
  S.q = $("#q").value = q;
  S.state = 0;
  S.sel = null;
  S.open = false;
  render();
}

$("#q").addEventListener("input", (e) => setQuery(e.target.value));
$("#q").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); $(".hit")?.focus(); }
  if (e.key === "Escape") { if (S.q) setQuery(""); else e.target.blur(); }
});

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-pick], [data-sugg], [data-state], [data-retry], [data-back], #theme");
  if (!t) return;
  if (t.id === "theme") { S.theme = S.theme === "dark" ? "light" : "dark"; return render(); }
  if (t.dataset.pick) return pick(t.dataset.pick, { from: t.classList.contains("dot") ? "dot" : "hit" });
  if (t.dataset.sugg) { setQuery(t.dataset.sugg); return $(".hit")?.focus(); }
  if (t.dataset.state) return applyState(+t.dataset.state);
  if (t.hasAttribute("data-retry")) return rebuildIndex();
  if (t.hasAttribute("data-back")) return closeSheet();
});

document.addEventListener("keydown", (e) => {
  if (e.target === $("#q") || e.metaKey || e.ctrlKey || e.altKey) return;
  const dot = e.target.closest?.(".dot[data-pick]");
  if (dot && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); return pick(dot.dataset.pick, { from: "dot" }); }
  if (e.key === "/") { e.preventDefault(); return $("#q").focus(); }
  if (/^[1-6]$/.test(e.key)) return applyState(+e.key);
  if (e.key === "Escape") { if (S.open) return closeSheet(); if (S.q) { setQuery(""); return $("#q").focus(); } }
  const hit = e.target.closest?.(".hit");
  if (!hit || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  const all = [...document.querySelectorAll(".hit")];
  const next = all[all.indexOf(hit) + (e.key === "ArrowDown" ? 1 : -1)];
  if (next) pick(next.dataset.pick, { open: false });
  else if (e.key === "ArrowUp") $("#q").focus();
});

let wasNarrow = narrow();
addEventListener("resize", () => {
  if (wasNarrow === narrow()) return;
  wasNarrow = narrow();
  render();
});
