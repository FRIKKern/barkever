import { knit, label, place, rect } from "../roadmap/stitches.mjs";
import { accent, card, dot, icon, notebook, plus, rule, select } from "./chrome.mjs";
import { focusPoint, leaveMap, show } from "./motion.mjs";

function bar() {
  return rect(6, 6, 812, 56, card) + rect(6, 62, 812, 1, rule)
    + show(11, knit(18, 17, 104, 34, select), leaveMap + .28)
    + icon("back", 24, 26) + label(46, 39, "Notes", "heading") + label(94, 39, "Esc", "mono")
    + label(146, 40, "Map", "title") + plus(212, 28) + label(234, 39, "New note", "control")
    + label(332, 39, "3 notes · 1 notebooks · 2 links", "sub")
    + rect(638, 34, 14, 2, "var(--ink)") + label(674, 39, "126%", "mono") + plus(730, 28)
    + label(778, 39, "Fit", "control");
}

function graph(point) {
  const ring = (x, y) => `<circle cx="${x}" cy="${y}" r="15" fill="none" stroke="${accent}" stroke-width="2"/>`;
  const arrow = (path, head, colour) => `<path d="${path}" fill="none" stroke="${colour}" stroke-width="2"/><path d="${head}" fill="${colour}"/>`;
  return place(0, 36, `<rect x="36" y="140" width="454" height="198" rx="24" fill="${notebook}" fill-opacity=".09" stroke="${notebook}" stroke-opacity=".42"/>`
    + dot(58, 161, 5) + label(72, 166, "Skye 3", "heading")
    + arrow("M254 272Q225 230 184 214", "M174 210 187 209 182 220Z", point ? "var(--edge)" : accent)
    + arrow("M272 272Q301 230 342 214", "M352 210 339 209 344 220Z", accent)
    + dot(164, 206, 9) + dot(362, 206, 9) + dot(263, 286, 10)
    + (point ? ring(362, 206) : ring(263, 286))
    + label(164, 240, "Tide times", "node")
    + label(263, 318, "Cliff walk", point ? "node" : "node active")
    + label(362, 240, "Neist Point", point ? "node active" : "node"));
}

function detail(time, title, snippet, incoming, outgoing) {
  return dot(550, 110) + label(562, 115, "Skye · " + time, "sub")
    + label(546, 145, title, "title") + label(546, 171, snippet)
    + label(546, 207, incoming, "heading") + label(562, 207, "linked from", "control")
    + label(682, 207, outgoing, "heading") + label(698, 207, "links to", "control");
}

export function map() {
  const walk = graph(false) + detail("17:20", "Cliff walk", "Take the west path to Neist Point", 0, 2);
  const point = graph(true) + detail("16:12", "Neist Point", "Lighthouse above the bay.", 1, 0);
  return rect(6, 6, 812, 506, "var(--paper)") + bar()
    + knit(530, 84, 274, 170, "var(--shadow)") + knit(526, 80, 274, 170, card, rule)
    + show(0, walk, focusPoint) + show(focusPoint, point, 10.76)
    + show(10.76, walk) + label(546, 235, "Click or press Enter to open", "sub")
    + label(412, 489, "Scroll or pinch to zoom · drag to pan · arrows move · Enter opens · Home and End go to the first and last note", "sub center");
}
