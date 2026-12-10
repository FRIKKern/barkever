function renderLog() {
  const rows = D.meetings.flatMap((m) => m.decided.map((t) => ({ t, m }))).reverse();
  const by = rows.reduce((acc, r) => ((acc[r.m.date] ??= []).push(r), acc), {});
  return `<section class="log">
    <header class="log-h"><h1>Decisions</h1><p>${rows.length} from ${new Set(rows.map((r) => r.m.id)).size} meetings, newest first.</p></header>
    <ol class="tl">${Object.entries(by).map(([date, rs]) => `<li class="tl-day">
      <span class="tl-d">${fmtDate(date)}</span>
      <ul>${rs.map((r) => `<li class="tl-i" style="--hue:var(--s${seriesById[r.m.series].hue})"><span class="tl-dot" aria-hidden="true"></span><span class="tl-t">${esc(r.t)}</span><button class="tl-m" data-meet="${r.m.id}">${esc(r.m.title)}</button></li>`).join("")}</ul>
    </li>`).join("")}</ol>
  </section>`;
}
