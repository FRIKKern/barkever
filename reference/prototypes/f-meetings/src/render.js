const STATE_NAMES = ["Series", "Meeting", "Start today", "Decisions", "Empty series", "Barkpark down"];

function render() {
  const keep = $("[data-keep]")?.scrollTop;
  document.documentElement.dataset.theme = S.theme;
  $("#side").innerHTML = renderSide();
  $("#banner").innerHTML = S.failing ? `<div class="banner" role="status"><i></i>Barkpark did not answer at ${D.now}. You see the copy on this Mac; one meeting is missing.</div>` : "";
  $("#view").innerHTML = S.view === "draft" ? renderDraft() : S.view === "log" ? renderLog() : renderSeries();
  $("#view").dataset.view = S.view;
  $("#toast").innerHTML = S.toast ? `<div class="toast">${esc(S.toast)}</div>` : "";
  $("#switcher").innerHTML = `<button class="on" tabindex="-1" aria-hidden="true">${S.state || "·"}</button><span class="rest">${STATE_NAMES.map((l, i) => `<button data-state="${i + 1}" title="${i + 1} · ${l}" aria-label="State ${i + 1}: ${l}">${i + 1}</button>`).join("")}</span>`;
  if (keep != null) $("[data-keep]").scrollTop = keep;
}

let toastTimer;
function flash(text) {
  S.toast = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { S.toast = null; render(); }, 3500);
}
