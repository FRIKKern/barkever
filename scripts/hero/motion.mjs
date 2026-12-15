import { stitches, tick } from "../roadmap/stitches.mjs";

export const cycle = 19;
export const linked = 3.1, openMap = 7.38, focusPoint = 9.24, leaveMap = 11.18;
export const syncing = 12.06, saved = 14.32, reset = 17.8;
const glide = "cubic-bezier(.2,.8,.2,1)";
const on = "opacity:1", off = "opacity:0";
const move = (x, y) => `transform:translate(${x}px,${y}px)`;
const frames = new Map();

export function keyframes() {
  return [...frames].map(([keys, name]) => `@keyframes ${name}{${keys}}`).join("\n");
}

function animate(points, rest, content) {
  const keys = points.map(([time, state, easing]) =>
    `${+(100 * time / cycle).toFixed(4)}%{${state}${easing ? ";animation-timing-function:" + easing : ""}}`).join("");
  const name = frames.get(keys) ?? "a" + frames.size;
  frames.set(keys, name);
  return `<g style="${rest};animation:${name} ${cycle}s steps(1,end) infinite">${content}</g>`;
}

export function show(start, body, end = cycle) {
  return animate([[0, start ? off : on], ...(start ? [[start, on]] : []), [end, off]], end === cycle ? on : off, body);
}

export function check(x, y, t, colour) {
  return Array.from(tick[0], (_, i) => show(t + .04 * i,
    stitches(tick.map(row => row[i]), x + 2 * i, y, colour))).join("");
}

function travel(stops, body) {
  const points = stops.flatMap(([t, x, y], i) => {
    const prev = stops[i - 1];
    return prev ? [[t - .28, move(prev[1], prev[2]), glide], [t, move(x, y)]] : [[0, move(x, y)]];
  });
  return animate(points, move(stops[0][1], stops[0][2]), body);
}

export function scenes(note, map, firstFrame) {
  const closed = "clip-path:inset(0 0 100% 0)", open = "clip-path:inset(0)";
  const reveal = animate([[0, open], [.12, closed], [reset, closed, glide], [reset + .28, open], [cycle, open]], closed, firstFrame);
  const overlay = travel([[0, 830, 0], [openMap + .28, 0, 0], [leaveMap + .28, 830, 0]], map);
  return note + show(openMap, overlay, leaveMap + .28) + reveal;
}

export function pointer() {
  const cursor = '<path fill="var(--ink)" stroke="var(--card)" stroke-width="2" d="M0 0V20L5 15L9 24L14 21L10 14H17Z"/>';
  return show(3.76, travel([
    [0, 358, 532], [4.26, 436, 406], [5.22, 436, 440], [6.18, 436, 474],
    [7.22, 102, 219], [focusPoint, 366, 236], [11.02, 56, 40], [11.46, -32, 114],
  ], cursor), 11.88);
}
