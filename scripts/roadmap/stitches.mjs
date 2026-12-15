export const place = (x, y, body) => `<g transform="translate(${x} ${y})">${body}</g>`;
export const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
export const label = (x, y, words, style = "body") => `<text class="${style}" x="${x}" y="${y}">${words}</text>`;

export function knit(x, y, w, h, fill, edge = "") {
  const d = `M4 0H${w - 4}v2h2v2h2V${h - 4}h-2v2h-2v2H4v-2H2v-2H0V4h2V2h2Z`;
  return place(x, y, `<path d="${d}" fill="${fill}"${edge && ` stroke="${edge}"`} shape-rendering="crispEdges"/>`);
}

export function stitches(rows, x, y, fill, size = 2) {
  return rows.map((row, j) => [...row.matchAll(/#+/g)].map(({0: run, index}) =>
    rect(x + size * index, y + size * j, size * run.length, size, fill)).join("")).join("");
}

export function maske(x, y, size, ink, shade) {
  const rows = [
    "##........##",
    ".##.####.##.",
    ".##########.",
    "#...####...#",
    "#.#.####.#.#",
    "#...####...#",
    "#####..#####",
    ".####..####.",
    "..########..",
    "...######...",
  ];
  const colour = (i, j, w, h, fill) => rect(i * size, j * size, w * size, h * size, fill);
  return place(x, y, stitches(rows, 0, 0, ink, size)
    + colour(4, 10, 4, 1, shade) + colour(5, 6, 2, 2, shade) + colour(5, 6, 1, 1, "#e5577a")
    + `<g class="blink">${colour(1, 3, 3, 1, ink)}${colour(8, 3, 3, 1, ink)}${colour(1, 5, 3, 1, ink)}${colour(8, 5, 3, 1, ink)}</g>`);
}

export const blink = `.blink{opacity:0;animation:blink 5.5s steps(1,end) infinite}
@keyframes blink{0%,42%,48%,100%{opacity:0}39%,46%{opacity:1}}`;
export const still = "@media (prefers-reduced-motion: reduce){*{animation:none!important}}";
export const tick = [".......#", "......##", ".....##.", "#...##..", "##.##...", ".###....", "..#....."];
