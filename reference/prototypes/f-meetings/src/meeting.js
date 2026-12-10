const tick = (a, extra = "") => `<li class="todo ${isDone(a) ? "done" : ""}">
  <button class="cb ${isDone(a) ? "on" : ""}" data-tick="${a.key}" role="checkbox" aria-checked="${isDone(a)}" aria-label="${esc(a.text)}"></button>
  <span class="todo-t">${esc(a.text)}${extra}</span></li>`;

const carried = (a) => tick(a, `<span class="from">from ${esc(shortName(a.from))} · open ${dayDiff(a.from.date, D.today)} days</span>`);

function col(title, cls, body, empty) {
  return `<section class="col ${cls}"><h2>${title}</h2>${body || `<p class="none">${empty}</p>`}</section>`;
}

function renderSeries() {
  const s = seriesById[S.series];
  const list = meetingsOf(s.id);
  const startBtn = s.next ? `<button class="btn primary" data-start="${s.id}"><span aria-hidden="true">+</span> ${s.next === D.today ? `Start today’s ${s.id === "weekly" ? "sync" : "meeting"}` : `Start ${fmtDay(s.next)}`}</button>` : "";
  if (!list.length) return `${renderStrip()}<article class="meet empty" style="--hue:var(--s${s.hue})">
    <svg class="empty-art" viewBox="0 0 200 40" aria-hidden="true"><path d="M10 20H190"/><circle class="nx" cx="100" cy="20" r="9"/></svg>
    <p class="empty-l">No ${esc(s.name.toLowerCase())} yet.${s.next ? ` The first one is ${fmtDate(s.next)}.` : ""}</p>
    ${s.next ? `<button class="btn primary" data-start="${s.id}">Start it now</button>` : ""}
  </article>`;
  const m = meetingById(S.meetingId) ?? list.at(-1);
  const i = list.indexOf(m);
  const head = `<header class="meet-h">
      <div class="steps"><button class="step" data-step="-1" ${i === 0 ? "disabled" : ""} aria-label="Earlier meeting">‹</button><button class="step" data-step="1" ${i === list.length - 1 ? "disabled" : ""} aria-label="Later meeting">›</button></div>
      <div class="meet-id"><div class="meet-s"><i class="sw" style="--hue:var(--s${s.hue})"></i>${esc(s.name)} · ${i + 1} of ${list.length}</div><h1>${esc(m.title)}</h1><div class="meet-d">${fmtDate(m.date)} · ${ago(m.date)}</div></div>
      ${startBtn}
    </header>`;
  if (S.failing === m.id) return `${renderStrip()}<article class="meet" style="--hue:var(--s${s.hue})">${head}
    <div class="fail-box" role="alert">${S.retrying ? `<span class="spin" aria-hidden="true"></span>Loading ${esc(shortName(m))}…` : `<b>${esc(shortName(m)).replace(/^\w/, (c) => c.toUpperCase())} could not be loaded.</b><span>Barkpark did not answer. Nothing is lost; it is still on the board.</span><button class="btn line" data-retry>Try again</button>`}</div></article>`;
  const own = m.actions.map((a) => tick(a)).join("");
  const from = openBefore(m).map(carried).join("");
  return `${renderStrip()}<article class="meet" style="--hue:var(--s${s.hue})">${head}
    <div class="cols">
      ${col("Said", "said", m.said.map((t) => `<p>${esc(t)}</p>`).join(""), "Nothing written down.")}
      ${col("Decided", "decided", m.decided.length ? `<ul>${m.decided.map((t) => `<li><span class="diamond" aria-hidden="true"></span>${esc(t)}</li>`).join("")}</ul>` : "", "No decisions.")}
      ${col("To do", "todo-c", own || from ? `<ul class="todos">${own}${from}</ul>` : "", "Nothing to do from this one.")}
    </div>
    ${m.links.length ? `<footer class="links"><span>Linked</span>${m.links.map((l) => `<span class="link">${esc(l.title)}</span>`).join("")}</footer>` : ""}
  </article>`;
}
