import { esc } from "./kit.mjs";
import { blink, label, maske, place, rect, stitches, still, tick } from "./stitches.mjs";

export function renderStrip({ milestones }, theme) {
  const [ink, muted, rail] = theme === "light" ? ["#1c1917", "#61584f", "#c7c1ba"] : ["#f3eee4", "#c9c3b9", "#595551"];
  const state = { done: "Done", moving: "In progress", ahead: "Planned" };
  const stations = milestones.map(({ name, status }, i) => {
    const x = Math.round(415 + (i - (milestones.length - 1) / 2) * 102);
    const step = status === "moving" ? maske(-18, 0, 3, ink, muted)
      : status === "done" ? stitches(tick, -8, 10, ink)
      : stitches([".####.", "##..##", "#....#", "#....#", "##..##", ".####."], -6, 12, muted);
    return place(x, 8, (i ? rect(-76, 16, 50, 2, rail) : "") + step
      + label(0, 57, esc(name)) + label(0, 77, state[status], "status"));
  });
  const desc = milestones.map(m => esc(m.name + " (" + state[m.status] + ")")).join(", ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="830" height="98" viewBox="0 0 830 98" role="img" aria-labelledby="title desc">
<title id="title">Barkever milestones</title>
<desc id="desc">${desc}.</desc>
<style>
text{font:600 15px system-ui,sans-serif;fill:${ink};text-anchor:middle}
.status{font:13px system-ui,sans-serif;fill:${muted}}
${blink}
${still}
</style>
${stations.join("\n")}
</svg>
`;
}
