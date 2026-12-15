const shape = (fill, d) => `<path fill="${fill}" d="${d}"/>`;
const bar = (x, y, w, h = 1) => `M${x} ${y}h${w}v${h}h-${w}Z`;

function ridge(points, bottom) {
  let [x, y] = points[0];
  let outline = `M${x} ${bottom}V${y}`;
  for (const [end, level] of points.slice(1)) {
    const slope = (level - y) / (end - x);
    const start = x, top = y;
    for (; x < end; x++) {
      const next = Math.round(top + slope * (x + 1 - start));
      if (y !== next) outline += `H${x + 1}V${next}`;
      y = next;
    }
    outline += `H${end}`;
  }
  return outline + `V${bottom}Z`;
}

function reflections() {
  const water = [], silver = [];
  for (let row = 0; row < 11; row++) {
    const y = 41 + row * 2;
    for (let x = (row * 17) % 19; x < 90; x += 21) {
      water.push(bar(x, y, 3 + (x + row * 13) % 12));
    }
    const left = 33 + row * 7 % 8;
    silver.push(bar(left, y, 4 + row * 5 % 13), bar(left - 4, y, 2), bar(left + 19, y, 2));
  }
  return shape("#869baa", water.join("")) + shape("#fff4d8", silver.join(""));
}

function lighthouse() {
  return [
    shape("#233342", "M96 37v-8h1v-8h1v-4h-2v-2h2V9h2V7h2V4h1v3h2v2h2v6h2v2h-2v4h1v8h1v8Z"),
    shape("#fcf6e7", "M97 36v-7h1v-8h1v-4h7v4h1v8h1v7Z"),
    shape("#bfc9cc", "M105 17h1v4h1v8h1v7h-2v-7h-1Z"),
    shape("#e5577a", "M99 19h7v2h-7ZM98 26h9v3h-9ZM98 9h2V8h5v1h2v1h-9Z"),
    shape("#263744", bar(101, 32, 3, 4) + bar(101, 23, 2, 2)),
    shape("#ffe2a1", bar(99, 11, 7, 4)),
    shape("#fff9e8", bar(101, 11, 3, 4)),
    shape("#fcf6e7", bar(112, 31, 17, 6)),
    shape("#273e50", "M110 32v-2h2v-2h2v-1h2v-3h2v3h9v1h2v2h2v2ZM115 34h2v3h-2ZM120 33h2v2h-2ZM125 33h2v2h-2Z"),
    shape("#ae4664", "M113 30h2v-2h11v1h2v2h-15Z"),
  ].join("");
}

export function neistPoint() {
  const sky = shape("#dce4e7", bar(0, 0, 146, 40));
  const sun = Array.from({ length: 18 }, (_, y) => {
    const r = Math.round(Math.sqrt(81 - (y - 8.5) ** 2));
    return bar(43 - r, y + 10, 2 * r);
  }).join("");
  return `<g transform="scale(2.5)" shape-rendering="crispEdges">
${sky}
${shape("#fff5d9", sun)}
${shape("#f7f6ef", "M0 9h9V7h12v2h6v2h9v1H0ZM58 20h10v-2h12v1h6v2H58ZM113 8h7V6h15v2h11v2h-33Z")}
${shape("#344a58", "M60 8h3v1h1v1h1V9h2V8h2v2h-2v1h-2v1h-2v-2h-3ZM73 6h2v1h2V6h2v1h-1v1h-3V7h-2ZM53 15h2v1h1v-1h2v1h-1v1h-2v-1h-2Z")}
${shape("#a9bcc6", ridge([[0, 19], [8, 17], [23, 27], [33, 24], [54, 35], [72, 26], [77, 27], [85, 22], [114, 36], [146, 24]], 40))}
${shape("#768e9e", ridge([[0, 22], [9, 25], [15, 24], [33, 34], [45, 36], [49, 38], [62, 36], [83, 30], [97, 32]], 40))}
${shape("#4e687d", ridge([[0, 29], [9, 32], [11, 31], [22, 36], [34, 38], [35, 40]], 40))}
${shape("#607e93", bar(0, 40, 146, 24))}
${reflections()}
${lighthouse()}
${shape("#253948", "M39 64v-2h16v-2h8v-2h4v-3h6v-2h4v-6h4v-5h5v-4h7v-2h40v-2h5v-2h8v32Z")}
${shape("#526b76", "M69 57v-2h6v-2h3v-6h4v-4h6v2h-3v6h-3v3h-4v3ZM90 48v-5h4v3h-2v2ZM96 46v-7h11v3h-7v4ZM132 40v-3h14v2h-8v1Z")}
${shape("#95a89e", "M81 44v-2h5v-4h7v-2h40v-2h5v-2h8v4h-9v2h-21v2h-9v-1H94v2h-5v1h-4v2Z")}
${shape("#182b38", ridge([[64, 64], [83, 59], [102, 48], [108, 49], [120, 44], [146, 39]], 64))}
${shape("#415969", "M94 58h4v-3h8v-2h8v-2h5v2h-3v1h-8v2h-6v1h-4v1ZM119 60h4v-3h6v-2h7v2h-4v1h-6v2ZM127 47h7v-2h8v2h-5v1h-10Z")}
</g>`;
}
