const LEXICON = {
  decide: ["decide", "decides", "decided", "decision", "decisions", "approved", "approve", "agree", "agreed", "signed", "drop", "dropped", "prefers", "narrowed", "picked", "chose"],
  cold: ["winter", "cold", "frost", "snow", "tyres", "sweater", "wool", "autumn", "november"],
  safe: ["safe", "safety", "risk", "risks", "danger", "checks", "battery"],
  cost: ["cost", "costs", "money", "budget", "estimate", "finance", "price", "rent", "spend", "expensive", "cheap", "pay"],
  trip: ["trip", "travel", "train", "hotel", "hotels", "packing", "passport", "cabin", "weekend", "flight", "charger"],
  food: ["food", "eat", "dinner", "recipe", "recipes", "soup", "sourdough", "fish", "groceries", "bread", "milk", "breakfast", "leeks", "carrots", "coffee", "cream", "bake", "lunch"],
  people: ["hire", "hiring", "designer", "onboarding", "team", "teams", "people", "ownership", "owner"],
  brand: ["name", "names", "naming", "brand", "rebrand", "logo", "typeface", "grotesks", "domains", "identity", "moodboard"],
  find: ["find", "navigation", "sitemap", "structure", "ia", "organizing", "labelling", "filters", "menu"],
  when: ["deadline", "quarter", "timeline", "date", "january", "month", "schedule"],
  words: ["writing", "write", "copy", "words", "content", "plain", "sentence", "scan"],
  garden: ["garden", "plant", "tulip", "tulips", "bulbs", "roses", "leaves", "rake", "sow", "peas", "prune", "apple", "tree"],
  offline: ["offline", "sync", "syncs", "depot", "local", "device", "cloud", "conflicts", "connection"],
  read: ["read", "reading", "book", "books", "article", "podcast", "listen", "chapter"],
  launch: ["launch", "press", "release", "ship", "shipped", "beta"],
  calm: ["calm", "calmer", "quiet", "visible", "predictable", "cleaner", "clean", "simple"],
};

const SUGGESTIONS = ["getting ready for winter", "what did we decide", "how much will it cost", "something to read on the train"];

const inline = (c) => c.value ?? c.children.map((x) => x.value).join("");
const filler = (items) => items.every((it) => ["One", "Two", "Three"].includes((Array.isArray(it) ? it : it.content).map(inline).join("")));

function passages(n) {
  const out = [n.title];
  for (const b of n.body.blocks) {
    if (b.type === "heading" && b.text !== "Summary") out.push(b.text);
    if (b.type === "paragraph") {
      const text = b.content.map(inline).join("");
      if (!/^See .*\.$/.test(text)) out.push(text);
    }
    if (b.type === "list" && !filler(b.items)) out.push(b.items.map((it) => (Array.isArray(it) ? it : it.content).map(inline).join("")).join(" · "));
  }
  return out;
}

export function recall(docs) {
  const notebooks = docs.filter((d) => d._type === "notebook").map((d, i) => ({ id: d._id, name: d.name, hue: i + 1 }));
  const notes = docs.filter((d) => d._type === "note").map((n, order) => ({ id: n._id, order, title: n.title, nb: n.notebook._ref, tags: n.tags, passages: passages(n) }));
  return { notebooks, notes, lexicon: LEXICON, suggestions: SUGGESTIONS };
}
