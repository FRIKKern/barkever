import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { editor } from "./hero/editor.mjs";
import { map } from "./hero/map.mjs";
import { keyframes, pointer, scenes } from "./hero/motion.mjs";
import { neistPoint } from "./hero/point.mjs";
import { blink, knit, still } from "./roadmap/stitches.mjs";

const palette = {
  light: "--paper:#f7f7f7;--rail:#efefef;--card:#ffffff;--ink:#141414;--muted:#565656;--edge:#c1c1c1;--rule:#d4d4d4;--shadow:#dedede;--accent:#3a62b5;--select:#e6ebf5;--notebook:#3b8b7c;--green:#2ea043;--amber:#aa6900",
  dark: "--paper:#181818;--rail:#121212;--card:#1f1f1f;--ink:#ededed;--muted:#bdbdbd;--edge:#555555;--rule:#444444;--shadow:#080808;--accent:#84a3e6;--select:#252d3d;--notebook:#5fb7a5;--green:#3fcf8e;--amber:#d29922",
};
function font(name) {
  const data = readFileSync(new URL(`hero/${name.replace(" ", "")}-var-latin.woff2`, import.meta.url)).toString("base64");
  return `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:100 900}`;
}

const firstFrame = editor((start, body) => start === 0 ? body : "");
const board = scenes(editor(), map(), firstFrame) + pointer();
const styles = `${font("Geist")}
${font("Geist Mono")}
text{fill:var(--ink);font:475 15px Geist,system-ui,sans-serif}
.title{font-size:16px;font-weight:680}
.heading,.status,.active{font-weight:625}
.control,.sub,.status{font-size:14px}
.caps,.mono,.small{font-size:12px}
.caps{letter-spacing:1px;font-weight:650}
.mono,.entry{font-family:"Geist Mono",monospace;font-weight:500}
.sub,.done,.caps,.mono,.small,.node{fill:var(--muted)}
.done{text-decoration:line-through}
.link{font-weight:600;fill:var(--accent)}
.node,.center{text-anchor:middle}
.active{fill:var(--ink)}
.end{text-anchor:end}
.spin{transform-origin:8px 8px;animation:turn .8s steps(4,end) infinite}
@keyframes turn{to{transform:rotate(360deg)}}
${blink}
${keyframes()}
${still}`;

function render(theme) {
  const colours = theme === "auto"
    ? `svg{${palette.light}}@media (prefers-color-scheme: dark){svg{${palette.dark}}}`
    : `svg{${palette[theme]}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 830 524" width="830" height="524" role="img" aria-labelledby="title desc">
<title id="title">Barkever · A walk on Skye</title>
<desc id="desc">Offline, a walker types [[Neist Point]] in Cliff walk and checks off a camera, tripod and headlamp beneath a lighthouse sketch. The map shows links to Tide times and Neist Point. Back in the editor, the note syncs and reads Saved.</desc>
<style>
${colours}
${styles}
</style>
<defs>
<g id="coast">${neistPoint()}</g>
<clipPath id="window"><rect x="6" y="6" width="812" height="506" rx="5"/></clipPath>
</defs>
${knit(10, 10, 812, 506, "var(--shadow)")}
<g clip-path="url(#window)">${board}</g>
${knit(6, 6, 812, 506, "none", "var(--edge)")}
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
