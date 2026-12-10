const SERIES = [
  { id: "weekly", name: "Weekly sync", tag: "weekly", hue: 1, next: "2026-10-29" },
  { id: "client", name: "Client calls", tag: "client", hue: 2, next: "2026-11-05" },
  { id: "kari", name: "1:1 with Kari", tag: "1on1", hue: 3, next: "2026-10-30" },
  { id: "retro", name: "Retros", tag: "retro", hue: 4, next: "2026-11-04" },
  { id: "planning", name: "Planning", tag: "planning", hue: 5, next: null },
  { id: "crit", name: "Design crit", tag: "crit", hue: 6, next: "2026-11-03" },
];

const DATES = {
  "fx-note-15": "2026-09-30", "fx-note-17": "2026-10-01", "fx-note-10": "2026-10-08", "fx-note-11": "2026-10-15",
  "fx-note-16": "2026-10-16", "fx-note-13": "2026-10-20", "fx-note-12": "2026-10-22", "fx-note-14": "2026-10-23",
};

const DECIDED = /^(Decision|Try):|^Three bets|approved|signed off|narrowed|prefers|waits\.$|first, then/i;
const inline = (c) => c.value ?? c.children.map((x) => x.value).join("");

function sections(n) {
  const said = [], decided = [], actions = [];
  for (const b of n.body.blocks) {
    if (b.type === "paragraph") {
      const text = b.content.map(inline).join("");
      if (/^See .*\.$/.test(text)) continue;
      if (DECIDED.test(text)) decided.push(text.replace(/^Decision:\s*/, "").replace(/^\w/, (c) => c.toUpperCase()));
      else said.push(text);
    }
    if (b.type === "list" && b.task) b.items.forEach((it, i) => actions.push({ key: `${n._id}:${i}`, text: it.content.map(inline).join(""), done: it.checked }));
  }
  return { said, decided, actions };
}

export function meetings(docs) {
  const titles = Object.fromEntries(docs.filter((d) => d._type === "note").map((d) => [d._id, d.title]));
  const list = docs.filter((d) => d._type === "note" && DATES[d._id]).map((n) => ({
    id: n._id,
    title: n.title,
    series: SERIES.find((s) => n.tags.includes(s.tag)).id,
    date: DATES[n._id],
    ...sections(n),
    links: n.links.map((l) => ({ id: l._ref, title: titles[l._ref] })),
  }));
  return { today: "2026-10-29", now: "14:20", from: "2026-09-28", to: "2026-11-08", series: SERIES, meetings: list.sort((a, b) => a.date.localeCompare(b.date)) };
}
