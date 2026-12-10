const PRISTINE = structuredClone({ meetings: D.meetings, series: D.series });

function applyState(n) {
  D.meetings = structuredClone(PRISTINE.meetings);
  D.series.forEach((s, i) => (s.next = PRISTINE.series[i].next));
  Object.assign(S, { state: n, view: "series", series: "weekly", meetingId: null, draft: null, done: {}, failing: null, retrying: false, toast: null });
  if (n === 2) S.meetingId = "fx-note-11";
  if (n === 3) startDraft("weekly");
  if (n === 4) S.view = "log";
  if (n === 5) S.series = "crit";
  if (n === 6) Object.assign(S, { failing: "fx-note-12", meetingId: "fx-note-12" });
  history.replaceState(null, "", `${location.search}#s=${n}`);
  render();
  if (n === 3) $("#said")?.focus();
}
