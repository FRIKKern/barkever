import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { map } from "./hero/map.mjs";
import { blink, still } from "./roadmap/stitches.mjs";

const palette = {
  light: "--paper:#f7f7f7;--card:#ffffff;--ink:#141414;--muted:#565656;--edge:#c1c1c1;--rule:#d4d4d4;--shadow:#dedede;--dot:#d4d4d4;--wire:#757575;--selected:#343434;--green:#2ea043;--amber:#aa6900",
  dark: "--paper:#121212;--card:#1f1f1f;--ink:#ededed;--muted:#bdbdbd;--edge:#555555;--rule:#444444;--shadow:#080808;--dot:#2d2d2d;--wire:#a2a2a2;--selected:#ededed;--green:#3fcf8e;--amber:#d29922",
};
function font(name) {
  const data = readFileSync(new URL(`hero/${name.replace(" ", "")}-var-latin.woff2`, import.meta.url)).toString("base64");
  return `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:100 900}`;
}

const board = map();
const styles = `${font("Geist")}
${font("Geist Mono")}
text{fill:var(--ink);font:450 16px Geist,system-ui,sans-serif}
.title{font-size:20px;font-weight:650}
.body,.done{font-size:17px}
.heading,.status{font-weight:600}
.tab,.done,.mono{fill:var(--muted)}
.done{text-decoration:line-through}
.mono,.entry{font:500 15px "Geist Mono",monospace}
.spin{transform-origin:8px 8px;animation:turn .8s steps(4,end) infinite}
@keyframes turn{to{transform:rotate(360deg)}}
${blink}
${board.css}
${still}`;

function render(theme) {
  const colours = theme === "auto"
    ? `svg{${palette.light}}@media (prefers-color-scheme: dark){svg{${palette.dark}}}`
    : `svg{${palette[theme]}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 830 500" width="830" height="500" role="img" aria-labelledby="title desc">
<title id="title">Barkever · A walk on Skye</title>
<desc id="desc">A map of three notes. Offline, the walker links Cliff walk to a sketch of Neist Point and a packing list. They tick off a camera, tripod and headlamp. When the connection returns, all three notes sync without conflicts.</desc>
<style>
${colours}
${styles}
</style>
<defs><pattern id="dots" patternUnits="userSpaceOnUse" width="20" height="20"><rect x="9" y="9" width="2" height="2" fill="var(--dot)"/></pattern></defs>
${board.svg}
</svg>
`;
}

const check = process.argv.includes("--check");
for (const theme of ["light", "dark", "auto"]) {
  const file = theme === "auto" ? "docs/images/hero.svg" : `docs/images/brand/hero-${theme}.svg`;
  const target = new URL("../" + file, import.meta.url);
  const svg = render(theme);
  if (check) {
    if (readFileSync(target, "utf8") !== svg) {
      console.error(`${file} is stale. Run npm run hero.`);
      process.exitCode = 1;
    }
  } else {
    mkdirSync(new URL(".", target), { recursive: true });
    writeFileSync(target, svg);
    console.log(file, Buffer.byteLength(svg), "bytes");
  }
}
