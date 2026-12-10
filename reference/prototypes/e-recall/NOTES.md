# E · Recall

![Search by meaning](01-search.webp)

**Idea.** Search that reads for meaning, not just matching words (P7 semantic search). Type a question in your own words. Each note lands on a ring around your query: closer means nearer in meaning. A filled dot shares your words; a hollow dot only means the same. "Why it's here" names the bridge, for example `winter ≈ frost`.

**Good.** The ring shows at a glance what plain keyword search would miss. For "getting ready for winter", 2 notes share the word and 3 more turn up only by meaning. Each hit shows a closeness bar and the line that matched, with your own words marked yellow and meaning matches underlined. The index has states you can see: still reading (31 of 50) and off (exact words only, map hidden, Rebuild index).

**Trade-off.** Meaning comes from a small word-group table in `recall.mjs` that is tuned to the fixtures. No model runs. Odd matches show how real embeddings can fail: "Book the dentist" comes back for "read". The ring places notebooks by sector, so notes in the same notebook can crowd together.

**With more time.** Real local embeddings, open the note at the line that matched, merge with Ask so an answer cites these hits.

States: 1 start · 2 winter · 3 decisions · 4 no match · 5 index error · 6 still reading. Keys: `/` search, `↑` `↓` results, `Esc` clear or close.

Run: `node build.mjs`, open `index.html` (`?theme=dark`, `#s=1`–`6`).
