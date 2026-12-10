function startDraft(sid) {
  const s = seriesById[sid];
  S.view = "draft";
  if (S.draft?.series === sid) return;
  const date = s.next ?? D.today;
  const title = sid === "weekly" ? `Weekly sync, week ${isoWeek(date)}` : `${s.name}: ${fmtDay(date)}`;
  S.draft = { series: sid, date, title, said: "", decided: [], actions: [] };
}

function renderDraft() {
  const d = S.draft, s = seriesById[d.series];
  const prev = meetingsOf(s.id).at(-1);
  const open = openNow(s.id);
  const own = d.actions.map((a) => tick(a)).join("");
  return `<article class="meet draft" style="--hue:var(--s${s.hue})">
    <header class="meet-h">
      <div class="meet-id"><div class="meet-s"><i class="sw" style="--hue:var(--s${s.hue})"></i>${esc(s.name)} · draft · saved on this Mac</div><h1>${esc(d.title)}</h1><div class="meet-d">${fmtDate(d.date)} · ${ago(d.date)}</div></div>
      <div class="acts"><button class="btn" data-discard>Discard</button><button class="btn primary" data-finish>Done</button></div>
    </header>
    ${open.length || prev?.decided.length ? `<div class="brief">
      ${open.length ? `<section><h2>Still open from earlier</h2><ul class="todos">${open.map(carried).join("")}</ul></section>` : ""}
      ${prev?.decided.length ? `<section><h2>Check on last time’s decisions</h2><ul>${prev.decided.map((t) => `<li><span class="diamond" aria-hidden="true"></span>${esc(t)} <span class="from">${esc(shortName(prev))}</span></li>`).join("")}</ul></section>` : ""}
    </div>` : `<p class="brief-none">First one in this series: nothing carried over.</p>`}
    <div class="cols">
      <section class="col said"><h2><label for="said">Said</label></h2><textarea id="said" placeholder="What came up">${esc(d.said)}</textarea></section>
      <section class="col decided"><h2>Decided</h2><ul>${d.decided.map((t) => `<li><span class="diamond" aria-hidden="true"></span>${esc(t)}</li>`).join("")}</ul><input class="add" data-add="decided" placeholder="Add a decision, then Enter" aria-label="Add a decision"></section>
      <section class="col todo-c"><h2>To do</h2><ul class="todos">${own}</ul><input class="add" data-add="actions" placeholder="Add a to-do, then Enter" aria-label="Add a to-do"></section>
    </div>
  </article>`;
}

function finishDraft() {
  const d = S.draft;
  const id = `draft-${d.series}-${d.date}`;
  D.meetings.push({ id, title: d.title, series: d.series, date: d.date, said: d.said.trim() ? d.said.trim().split(/\n+/) : [], decided: d.decided, actions: d.actions.map((a, i) => ({ ...a, key: `${id}:${i}` })), links: [] });
  D.meetings.sort((a, b) => a.date.localeCompare(b.date));
  const s = seriesById[d.series];
  s.next = d.series === "weekly" ? isoAdd(d.date, 7) : null;
  Object.assign(S, { view: "series", series: d.series, meetingId: id, draft: null, toast: `${d.title} saved` });
}
