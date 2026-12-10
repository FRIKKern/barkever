const STATES = [["", null], ["getting ready for winter", "fx-note-30"], ["what did we decide", "fx-note-10"], ["quantum physics homework", null], ["getting ready for winter", null], ["how much will it cost", null]];
let readTimer;

function applyState(n) {
  clearInterval(readTimer);
  const [q, sel] = STATES[n - 1];
  Object.assign(S, { state: n, q, sel, open: false, index: n === 5 ? "error" : n === 6 ? "building" : "ready", read: n === 6 ? READ_SO_FAR : D.notes.length });
  $("#q").value = q;
  history.replaceState(null, "", `${location.search}#s=${n}`);
  render();
}

function rebuildIndex() {
  clearInterval(readTimer);
  Object.assign(S, { index: "building", read: 0 });
  render();
  readTimer = setInterval(() => {
    S.read = Math.min(D.notes.length, S.read + 5);
    if (S.read === D.notes.length) { clearInterval(readTimer); S.index = "ready"; }
    render();
  }, 140);
}
