import { readFileSync } from "node:fs";
import { place, rect } from "../roadmap/stitches.mjs";

export const ink = "var(--ink)", card = "var(--card)", muted = "var(--muted)", rule = "var(--rule)";
export const accent = "var(--accent)", notebook = "var(--notebook)", select = "var(--select)";
export const dot = (x, y, r = 4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${notebook}"/>`;
export const plus = (x, y) => rect(x, y + 6, 14, 2, ink) + rect(x + 6, y, 2, 14, ink);

const icons = readFileSync(new URL("../../app/src/ui/icons.tsx", import.meta.url), "utf8").split("\n");
export function icon(name, x, y, colour = muted) {
  const row = icons.find(line => line.startsWith("  " + name + ": "));
  if (!row) throw new Error("Missing Barkever icon " + name);
  const paths = row.trim().slice(name.length + 2, -1).replaceAll(/<\/?>/g, "");
  return place(x, y, `<g color="${colour}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">${paths}</g>`);
}
