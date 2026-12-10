const S = { view: "series", series: "weekly", meetingId: null, draft: null, done: {}, failing: null, retrying: false, toast: null, theme: "light", state: 1 };
const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const seriesById = Object.fromEntries(D.series.map((s) => [s.id, s]));
const meetingsOf = (sid) => D.meetings.filter((m) => m.series === sid);
const meetingById = (id) => D.meetings.find((m) => m.id === id);
const isDone = (a) => S.done[a.key] ?? a.done;
const narrow = () => matchMedia("(max-width: 760px)").matches;

function shortName(m) {
  const wk = m.title.match(/week (\d+)/);
  return wk ? `week ${wk[1]}` : fmtDay(m.date);
}

function openBefore(m) {
  return meetingsOf(m.series).filter((x) => x.date < m.date).flatMap((x) => x.actions.filter((a) => !isDone(a)).map((a) => ({ ...a, from: x })));
}

function openNow(sid) {
  return meetingsOf(sid).flatMap((x) => x.actions.filter((a) => !isDone(a)).map((a) => ({ ...a, from: x })));
}
