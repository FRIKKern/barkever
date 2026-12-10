function renderSide() {
  const items = D.series.map((s) => {
    const ms_ = meetingsOf(s.id);
    const open = openNow(s.id).length;
    const on = S.view !== "log" && S.series === s.id;
    return `<button class="ser ${on ? "on" : ""}" data-series="${s.id}" aria-current="${on}">
      <i class="sw" style="--hue:var(--s${s.hue})"></i>
      <span class="ser-main"><span class="ser-t">${esc(s.name)}</span><span class="ser-s">${ms_.length ? `${ms_.length} met` : "none yet"}${s.next ? ` · next ${s.next === D.today ? "today" : fmtDay(s.next)}` : ""}</span></span>
      ${open ? `<span class="open-n" title="${open} open to-do">${open}</span>` : ""}
    </button>`;
  }).join("");
  const decided = D.meetings.reduce((n, m) => n + m.decided.length, 0);
  const sync = S.failing ? `<div class="sync bad"><i></i>Barkpark not answering</div>` : `<div class="sync"><i></i>Synced ${D.now}</div>`;
  return `<div class="brand"><span class="brand-mark" aria-hidden="true"></span><span class="brand-name">Meetings</span></div>
    <nav class="sers">${items}</nav>
    <div class="side-h">Across all</div>
    <button class="ser ${S.view === "log" ? "on" : ""}" data-log aria-current="${S.view === "log"}"><span class="diamond" aria-hidden="true"></span><span class="ser-main"><span class="ser-t">Decisions</span><span class="ser-s">${decided} so far</span></span></button>
    <div class="side-foot">${sync}<button id="theme" class="icon-btn" title="Light or dark" aria-label="Light or dark">◐</button></div>`;
}
