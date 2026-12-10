function refocus(sel) { $(sel)?.focus(); }

function showSeries(sid, meetingId = null) {
  Object.assign(S, { view: "series", series: sid, meetingId, state: 0 });
  render();
}

function step(dir) {
  const list = meetingsOf(S.series);
  const cur = meetingById(S.meetingId) ?? list.at(-1);
  const next = list[list.indexOf(cur) + dir];
  if (!next) return;
  S.meetingId = next.id;
  render();
  refocus(`.mt[data-meet="${next.id}"]`);
}

function retry() {
  S.retrying = true;
  render();
  setTimeout(() => {
    Object.assign(S, { failing: null, retrying: false });
    flash("Week 43 is back");
    render();
    refocus(`.mt[data-meet="${S.meetingId}"]`);
  }, 900);
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t || t.disabled) return;
  const d = t.dataset;
  if (t.id === "theme") { S.theme = S.theme === "dark" ? "light" : "dark"; return render(); }
  if (d.state) return applyState(+d.state);
  if (d.series) { showSeries(d.series); return refocus(`.ser[data-series="${d.series}"]`); }
  if (d.meet) { const m = meetingById(d.meet); showSeries(m.series, m.id); return refocus(`.mt[data-meet="${m.id}"]`); }
  if (d.step) return step(+d.step);
  if (d.start) { startDraft(d.start); S.state = 0; render(); return refocus("#said"); }
  if (d.tick) {
    const a = [...D.meetings.flatMap((m) => m.actions), ...(S.draft?.actions ?? [])].find((x) => x.key === d.tick);
    S.done[d.tick] = !isDone(a);
    render();
    return refocus(`[data-tick="${d.tick}"]`);
  }
  if (d.retry != null) return retry();
  if (d.finish != null) { finishDraft(); flash(S.toast); render(); return refocus(".mt.on"); }
  if (d.discard != null) { const sid = S.draft.series; S.draft = null; showSeries(sid); return refocus(`.ser[data-series="${sid}"]`); }
  if (d.log != null) { Object.assign(S, { view: "log", state: 0 }); render(); return refocus("[data-log]"); }
});

document.addEventListener("input", (e) => {
  if (e.target.id === "said" && S.draft) S.draft.said = e.target.value;
});

document.addEventListener("keydown", (e) => {
  const field = e.target.closest?.("input, textarea");
  if (field) {
    if (e.key === "Escape") field.blur();
    if (e.key === "Enter" && field.dataset.add && field.value.trim()) {
      const kind = field.dataset.add, text = field.value.trim();
      if (kind === "decided") S.draft.decided.push(text);
      else S.draft.actions.push({ key: `draft:${S.draft.actions.length}`, text, done: false });
      render();
      refocus(`[data-add="${kind}"]`);
    }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^[1-6]$/.test(e.key)) return applyState(+e.key);
  if (S.view === "series" && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.target.closest(".switcher")) { e.preventDefault(); return step(e.key === "ArrowLeft" ? -1 : 1); }
  if (e.key === "n" && seriesById[S.series].next && S.view !== "draft") { startDraft(S.series); S.state = 0; render(); e.preventDefault(); return refocus("#said"); }
  if (e.key === "d") { Object.assign(S, { view: "log", state: 0 }); return render(); }
  if (e.key === "Escape" && S.view !== "series") return showSeries(S.draft?.series ?? S.series);
});
