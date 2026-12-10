function renderStrip() {
  const ticks = [];
  for (let d = D.from; d <= D.to; d = isoAdd(d, 7)) if (Math.abs(dayDiff(d, D.today)) > 4) ticks.push(`<span class="tick" style="left:${pos(d)}%">${fmtDay(d)}</span>`);
  const curId = S.meetingId ?? meetingsOf(S.series).at(-1)?.id;
  const lanes = D.series.map((s) => {
    const on = S.view !== "log" && S.series === s.id;
    const list = meetingsOf(s.id);
    const threads = openNow(s.id).map((a, i) => `<i class="thread" style="left:${pos(a.from.date)}%;width:${pos(D.today) - pos(a.from.date)}%;--row:${i}" title="${esc(a.text)} · open since ${fmtDay(a.from.date)}"></i>`).join("");
    const dots = list.map((m) => {
      const cur = on && S.view === "series" && curId === m.id;
      const fail = S.failing === m.id;
      return `<button class="mt ${cur ? "on" : ""} ${fail ? "fail" : ""}" style="left:${pos(m.date)}%" data-meet="${m.id}" aria-label="${esc(m.title)}, ${fmtDate(m.date)}${fail ? ", could not load" : ""}" title="${esc(m.title)} · ${fmtDate(m.date)}">${fail ? "!" : ""}</button>`;
    }).join("");
    const next = s.next ? `<button class="mt next ${S.view === "draft" && S.draft?.series === s.id ? "on" : ""}" style="left:${pos(s.next)}%" data-start="${s.id}" aria-label="Start ${esc(s.name)}, ${fmtDate(s.next)}" title="Next: ${fmtDate(s.next)}">+</button>` : "";
    return `<div class="lane ${on ? "on" : ""}" style="--hue:var(--s${s.hue})">
      <button class="lane-l" data-series="${s.id}" tabindex="-1">${esc(s.name)}</button>
      <div class="track"><div class="track-in">${threads}${dots}${next}</div></div>
    </div>`;
  }).join("");
  return `<section class="strip" aria-label="Meetings from ${fmtDay(D.from)} to ${fmtDay(D.to)}">
    <div class="axis"><div class="axis-in">${ticks.join("")}<span class="now" style="left:${pos(D.today)}%">Today</span></div></div>
    <div class="lanes"><div class="today-line" style="--at:${pos(D.today) / 100}"></div>${lanes}</div>
    <div class="strip-k"><span><i class="k-dot"></i>Meeting</span><span><i class="k-next">+</i>Next one</span><span><i class="k-thread"></i>To-do still open, from the meeting it came from until today</span></div>
  </section>`;
}
