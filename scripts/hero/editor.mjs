import { knit, label, maske, place, rect, stitches } from "../roadmap/stitches.mjs";
import { accent, card, dot, icon, ink, muted, notebook, plus, rule, select } from "./chrome.mjs";
import { check, linked, openMap, saved, show, syncing } from "./motion.mjs";

const tasks = [["Camera", 4.42], ["Tripod", 5.38], ["Headlamp", 6.34]];

function miniMap(at) {
  const edge = 'fill="none" stroke="var(--muted)" stroke-width="2"';
  return knit(20, 336, 156, 116, card, rule)
    + label(30, 359, "Map", "heading")
    + at(0, label(166, 359, "3 notes · 1 links", "end small"), linked)
    + at(linked, label(166, 359, "3 notes · 2 links", "end small"))
    + `<rect x="30" y="370" width="136" height="72" rx="10" fill="${notebook}" fill-opacity=".09"/>`
    + `<path d="M130 392Q108 402 66 392" ${edge}/>`
    + at(linked, `<path d="M66 392Q75 410 100 422" ${edge}/>`)
    + dot(130, 392, 7) + dot(100, 422, 7) + dot(66, 392, 9)
    + `<circle cx="66" cy="392" r="12" fill="none" stroke="${accent}" stroke-width="2"/>`;
}

function sidebar(at) {
  const item = (y, name, words) => icon(name, 32, y - 13) + label(60, y, words, "control");
  const count = n => label(162, 192, n, "mono end");
  const status = (text, fill) => `<circle cx="30" cy="490" r="4" fill="${fill}"/>` + label(44, 495, text, "control");
  return rect(6, 6, 184, 506, "var(--rail)") + rect(190, 6, 1, 506, rule)
    + maske(28, 18, 3, ink, muted) + label(76, 40, "Barkever", "title")
    + knit(20, 76, 156, 34, card, rule) + plus(32, 86) + label(60, 98, "New note", "heading")
    + knit(20, 116, 156, 30, select) + item(136, "notes", "All notes") + label(162, 136, "3", "mono end")
    + item(164, "day", "Today") + item(192, "tasks", "Tasks")
    + at(0, count(3), tasks[0][1])
    + tasks.map(([, t], i) => at(t, count(2 - i), tasks[i + 1]?.[1])).join("")
    + at(7.18, knit(20, 200, 156, 30, select), openMap + .28)
    + item(220, "map", "Map") + item(248, "trash", "Trash")
    + label(32, 284, "NOTEBOOKS", "caps") + dot(40, 306)
    + label(60, 311, "Skye", "control") + label(162, 311, "3", "mono end")
    + miniMap(at) + rect(6, 468, 184, 1, rule)
    + at(0, status("Offline · 1 to sync", "var(--amber)"), syncing)
    + at(syncing, status("Syncing 1", "var(--green)"), saved)
    + at(saved, status("Synced", "var(--green)"));
}

function list(at) {
  const degree = (y, n) => icon("link", 352, y - 13) + label(378, y, n, "mono end");
  const row = (y, title, time, snippet) => label(208, y, title, "heading") + label(378, y, time, "end mono")
    + dot(212, y + 20) + label(224, y + 25, snippet, "sub") + rect(191, y + 44, 203, 1, rule);
  return rect(191, 6, 203, 506, "var(--paper)") + rect(394, 6, 1, 506, rule)
    + knit(204, 18, 176, 32, card, rule) + icon("search", 214, 26) + label(240, 39, "Search notes", "sub")
    + label(208, 91, "All notes", "heading control") + label(274, 91, "3 notes", "small") + label(378, 91, "Recent ↓", "end small")
    + rect(191, 106, 203, 72, select) + rect(191, 106, 3, 72, accent)
    + row(134, "Cliff walk", "17:20", "Take the west…")
    + at(0, degree(159, 1), linked) + at(linked, degree(159, 2))
    + row(206, "Neist Point", "16:12", "Lighthouse…") + at(linked, degree(231, 1))
    + row(278, "Tide times", "15:35", "Low tide at 6…") + degree(303, 1);
}

function toolbar(at) {
  const arc = stitches(["....##..", ".....##.", "......##", ".......#"], 0, 0, accent);
  const track = stitches(["..####..", ".##..##.", "##....##", "#......#", "#......#", "##....##", ".##..##.", "..####.."], 0, 0, rule);
  const spinner = place(596, 26, track + `<g class="spin">${arc}</g>`);
  return rect(6, 62, 812, 1, rule) + dot(418, 34) + label(430, 39, "Skye", "sub")
    + at(0, label(678, 39, "Offline · saved on this device", "status end"), syncing)
    + at(syncing, spinner + label(678, 39, "Saving…", "status end"), saved)
    + at(saved, check(612, 28, saved, "var(--green)") + label(678, 39, "Saved", "status end"))
    + ["star", "rail", "download", "trash"].map((name, i) => icon(name, 698 + 30 * i, 26)).join("");
}

function link(x, y, w, title) {
  const arrow = ["..####", "....##", "...#.#", "..#..#", ".#....", "#....."];
  return knit(x, y - 17, w, 24, select) + stitches(arrow, x + 8, y - 11, accent) + label(x + 26, y, title, "link");
}

function writing(at) {
  const text = "[[Neist Point]]";
  const times = [0, .12, .25, .42, .58, .74, .88, 1.05, 1.18, 1.42, 1.55, 1.68, 1.82, 2, 2.28, 2.44];
  const typing = times.map((t, i) => at(t, label(578, 345, text.slice(0, i), "entry")
    + rect(579 + i * 9, 331, 2, 18, accent), times[i + 1] ?? linked)).join("");
  const picker = knit(600, 360, 192, 72, "var(--shadow)") + knit(596, 356, 192, 72, card, rule)
    + label(608, 378, "Link to note", "sub") + knit(604, 386, 176, 34, select)
    + label(614, 408, "Neist Point", "heading") + label(768, 408, "Skye", "end sub");
  return label(420, 345, "Take the west path to") + typing + at(.42, picker, 2.28)
    + at(linked, link(578, 345, 116, "Neist Point"));
}

function task(y, name, t, at) {
  const box = rect(420, y, 20, 20, muted) + rect(422, y + 2, 16, 16, card);
  return at(0, box + label(452, y + 16, name), t)
    + at(t, rect(420, y, 20, 20, accent) + check(422, y + 4, t, card) + label(452, y + 16, name, "done"));
}

export function editor(at = show) {
  return rect(6, 6, 812, 506, card) + sidebar(at) + list(at) + toolbar(at)
    + label(420, 94, "Cliff walk", "title") + dot(424, 116)
    + label(436, 121, "Skye", "sub") + label(488, 121, "+ tag", "sub") + label(554, 121, "Edited 17:20", "sub")
    + icon("link", 698, 108) + at(0, label(722, 121, "0 in · 1 out", "sub"), linked)
    + at(linked, label(722, 121, "0 in · 2 out", "sub"))
    + rect(420, 138, 372, 1, rule) + '<use href="#coast" x="420" y="154"/>'
    + label(420, 377, "Check") + link(472, 377, 110, "Tide times")
    + tasks.map(([name, t], i) => task(400 + 34 * i, name, t, at)).join("")
    + writing(at);
}
