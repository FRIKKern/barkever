const STOP = new Set("a about an and any are at be by can did do does for from get getting got how i in is it many me much my of on or our ready should so something the that this to us was we what when where which who will with you".split(" "));
const stem = (w) => (w.length > 4 ? w.replace(/(ing|ed|es|s|e)$/, "") : w);
const tokens = (s) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const LEX = new Map(Object.entries(D.lexicon).flatMap(([c, ws]) => ws.map((w) => [stem(w), c])));
const conceptOf = (t) => LEX.get(stem(t.toLowerCase())) ?? `w:${stem(t.toLowerCase())}`;
const PASSAGES = D.notes.flatMap((n) => n.passages.map((text, i) => {
  const toks = tokens(text);
  return { n, i, text, toks, cs: new Set(toks.map(conceptOf)) };
}));
const DF = new Map();
PASSAGES.forEach((p) => p.cs.forEach((c) => DF.set(c, (DF.get(c) ?? 0) + 1)));
const idf = (c) => Math.log(1 + PASSAGES.length / ((DF.get(c) ?? 0) + 0.5));

function parseQuery(q) {
  const words = tokens(q).filter((w) => !STOP.has(w));
  const cs = new Map();
  words.forEach((w) => { const c = conceptOf(w); cs.set(c, [...(cs.get(c) ?? []), w]); });
  return { words, cs, total: [...cs.keys()].filter((c) => DF.has(c)).reduce((s, c) => s + idf(c), 0) };
}

function scorePassage(p, Q) {
  const hit = [...Q.cs.keys()].filter((c) => p.cs.has(c));
  if (!hit.length) return null;
  const cover = hit.reduce((s, c) => s + idf(c), 0) / Q.total;
  const dense = Math.min(1, p.toks.filter((t) => hit.includes(conceptOf(t))).length / Math.sqrt(p.toks.length));
  const exact = p.toks.some((t) => Q.words.some((w) => stem(w) === stem(t)));
  return { p, exact, score: Math.min(1, cover * (0.55 + 0.35 * dense) + (exact ? 0.1 : 0)), hit };
}

const meaningOn = (n) => S.index === "ready" || (S.index === "building" && n.order < S.read);

function search(q) {
  const Q = parseQuery(q);
  if (!Q.total) return { Q, hits: [] };
  const best = new Map();
  for (const p of PASSAGES) {
    const r = scorePassage(p, Q);
    if (!r || (!r.exact && !meaningOn(p.n))) continue;
    const cur = best.get(p.n.id);
    const exact = r.exact || !!cur?.exact;
    if (!cur || r.score > cur.score) best.set(p.n.id, { ...r, n: p.n, exact });
    else cur.exact = exact;
  }
  const hits = [...best.values()].filter((h) => h.score >= 0.35).sort((a, b) => b.score - a.score || a.n.order - b.n.order).slice(0, 12);
  return { Q, hits };
}

function bridges(h, Q) {
  return h.hit.map((c) => {
    const q = Q.cs.get(c)[0];
    const t = h.p.toks.find((x) => conceptOf(x) === c);
    return { q, t, same: stem(q) === stem(t) };
  });
}

function marked(text, Q) {
  return text.split(/([A-Za-z0-9]+)/).map((part, i) => {
    if (i % 2 === 0) return esc(part);
    const c = conceptOf(part);
    if (!Q.cs.has(c)) return esc(part);
    const same = Q.words.some((w) => stem(w) === stem(part.toLowerCase()));
    if (!same && S.index === "error") return esc(part);
    return `<mark class="${same ? "ex" : "mn"}">${esc(part)}</mark>`;
  }).join("");
}
