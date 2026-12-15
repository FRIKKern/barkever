import { neistPoint } from "./point.mjs";
import { knit, label, maske, place, rect, stitches, tick } from "../roadmap/stitches.mjs";

const ink = "var(--ink)", card = "var(--card)", muted = "var(--muted)", edge = "var(--edge)";
const success = "var(--green)", rose = "#e5577a";
const cycle = 22;
const glide = "cubic-bezier(.2,.8,.2,1)";
const on = "opacity:1", off = "opacity:0";
const move = (x, y) => `transform:translate(${x}px,${y}px)`;
const frames = new Map();

function animate(points, rest, content) {
  const keys = points.map(([time, state, easing]) =>
    `${+(100 * time / cycle).toFixed(4)}%{${state}${easing ? ";animation-timing-function:" + easing : ""}}`).join("");
  const name = frames.get(keys) ?? "a" + frames.size;
  frames.set(keys, name);
  return `<g style="${rest};animation:${name} ${cycle}s steps(1,end) infinite">${content}</g>`;
}

const show = (start, body, end = cycle) => animate([[0, start ? off : on], ...(start ? [[start, on]] : []), [end, off]], end === cycle ? on : off, body);
const settle = (x, y, t, body) => animate([[0, move(x, y)], [t, move(x, y), glide], [t + .28, move(0, 0)]], move(0, 0), body);

function check(x, y, t, colour = success) {
  return Array.from(tick[0], (_, i) => show(t + .04 * i,
    stitches(tick.map(row => row[i]), x + 2 * i, y, colour))).join("");
}

function panel(w, h) {
  return knit(4, 4, w, h, "var(--shadow)") + knit(0, 0, w, h, card, edge);
}

function network() {
  const down = stitches(["...####....", "..##..##..#", "..#.....##.", ".#.....###.", "#.....#...#", "#....#....#", ".#..#....#.", "..######...", "..#........"], 0, 0, "var(--amber)");
  const arc = stitches(["...###..", "..#...#.", ".#.....#", ".#.....#", "........", "........", "........", "........"], 0, 0, muted);
  const sync = `<g class="spin">${arc}</g>` + label(30, 14, "Syncing · 3 notes", "status");
  return place(600, 28,
    show(0, down + label(30, 14, "Offline · Saved locally", "status"), 14.7)
    + show(14.7, sync, 17.2)
    + show(17.2, check(4, 2, 17.2) + label(30, 14, "Synced · 0 conflicts", "status")));
}

function toolbar() {
  return maske(30, 20, 3, ink, muted) + label(80, 42, "Barkever", "title")
    + rect(184, 24, 1, 24, edge) + label(202, 42, "Skye journal", "heading")
    + label(368, 42, "Notes", "tab") + label(436, 42, "Tasks", "tab") + label(500, 42, "Map", "heading")
    + rect(498, 62, 38, 2, ink) + network();
}

function controls() {
  return place(44, 426, knit(0, 0, 170, 36, card, edge)
    + rect(14, 17, 12, 2, ink) + label(44, 23, "100%", "mono")
    + rect(94, 17, 12, 2, ink) + rect(99, 12, 2, 12, ink)
    + rect(120, 6, 1, 24, edge) + label(136, 23, "Fit", "tab")
    + rect(186, 6, 152, 24, "var(--paper)")
    + show(0, label(190, 23, "3 notes · 0 links", "mono"), 3.6)
    + show(3.6, label(190, 23, "3 notes · 1 link", "mono"), 8.2)
    + show(8.2, label(190, 23, "3 notes · 2 links", "mono")));
}

const note = ["#######..", "#.....##.", "#.....###", "#.......#", "#.#####.#", "#.......#", "#.###...#", "#.......#", "#########"];
const image = ["##########", "#........#", "#.##.....#", "#.##..#..#", "#....###.#", "#.#.#...##", "##.#.....#", "#........#", "##########"];
const list = ["##.......", "##..#####", ".........", "##.......", "##..#####", ".........", "##.......", "##..#####", "........."];
const arrow = ["..######", ".....###", "....##.#", "...##..#", "..##...#", ".##....#", "##......"];
const heading = (icon, name, w, sync) => stitches(icon, 18, 16, muted) + label(50, 31, name, "title") + check(w - 36, 18, sync);

function link(y, title, start, chosen) {
  const input = "[[" + title;
  const times = [start, ...Array.from(input, (_, i) => start + .5 + i * .1 + (i > 1 ? .25 : 0))];
  const typing = times.map((t, i) => show(t, label(0, 0, input.slice(0, i) + "▏", "entry"), times[i + 1] ?? chosen));
  return place(20, y, typing.join("")
    + show(chosen, stitches(arrow, 0, -12, muted) + label(28, 0, title, "heading")));
}

function journal() {
  const body = heading(note, "Cliff walk", 298, 15.2)
    + label(20, 72, "Take the west path at dusk.")
    + label(20, 96, "Bring a light for the way back.")
    + rect(20, 118, 258, 1, "var(--rule)")
    + link(150, "Neist Point", .2, 3.6) + link(184, "Packing list", 5.6, 8.2);
  return place(54, 142, show(0, panel(298, 172), 5.6) + show(5.6, panel(298, 208)) + body);
}

function sketch() {
  return place(456, 88, settle(24, 12, 3.6,
    panel(316, 190) + heading(image, "Neist Point", 316, 15.9) + place(12, 50, neistPoint())));
}

function task(y, name, time) {
  const open = rect(0, 0, 20, 20, muted) + rect(2, 2, 16, 16, card);
  const done = rect(0, 0, 20, 20, "var(--selected)") + check(2, 4, time, card);
  return place(20, y, show(0, open + label(34, 16, name), time)
    + show(time, done + label(34, 16, name, "done")));
}

function checklist() {
  return place(482, 302, settle(-42, 12, 8.2,
    panel(260, 156) + heading(list, "Packing list", 260, 16.6)
    + task(54, "Camera", 10.9) + task(86, "Tripod", 11.9) + task(118, "Headlamp", 13.1)));
}

function pointer() {
  const cursor = `<path fill="${ink}" stroke="${card}" stroke-width="2" d="M0 0V24L6 18L11 28L17 25L12 16H21Z"/>`;
  const path = [[9.4, 380, 500], [10.5, 511, 363], [11.5, 511, 395], [12.7, 511, 427], [13.9, 398, 502]];
  const points = path.flatMap(([t, x, y], i) => {
    const previous = path[i - 1];
    return previous ? [[t - .28, move(previous[1], previous[2]), glide], [t, move(x, y)]] : [[0, move(x, y)]];
  });
  return show(9.4, animate(points, move(0, 0), cursor), 14);
}

function thread(y, x2, y2, t) {
  const d = `M352 ${y}C406 ${y} ${x2 - 58} ${y2} ${x2} ${y2}`;
  const pin = (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="${card}" stroke="var(--wire)" stroke-width="2"/>`;
  const draw = n => "stroke-dashoffset:" + n;
  const segment = `<path d="${d}" fill="none" stroke="var(--wire)" stroke-width="2" pathLength="100" stroke-dasharray="100"/>`;
  return show(t, animate([[0, draw(100)], [t, draw(100), glide], [t + .28, draw(0)]], draw(0), segment)
    + pin(352, y) + show(t + .28, pin(x2, y2) + rect(x2 - 2, y2 - 2, 4, 4, rose)));
}

export function map() {
  frames.clear();
  const svg = knit(10, 10, 812, 482, "var(--shadow)") + knit(6, 6, 812, 482, card, edge)
    + rect(7, 64, 810, 420, "var(--paper)") + rect(7, 64, 810, 420, "url(#dots)")
    + rect(7, 64, 810, 1, "var(--rule)") + toolbar() + controls()
    + journal() + sketch() + checklist() + thread(286, 456, 184, 3.6) + thread(320, 482, 380, 8.2) + pointer();
  const css = [...frames].map(([keys, name]) => `@keyframes ${name}{${keys}}`).join("\n");
  return { svg, css };
}
