# 0054 Sync stores content and inline children that are not arrays as no inlines

Recorded 2026-12-10 from the first live e2e run (48502697724). Provisional pick, flagged for the owner. Amends the refetch half of #109.

```
Barkpark row                               refetch before            refetch now
paragraph content: "x" | {…} | 5           whole batch rejected      content: []
inline children: "x" | 5 | {…} | null      whole batch rejected      children: []
the same inside a JSON-encoded list item   whole batch rejected      re-encoded with []
title: 42, value: NaN, blocks: "x", …      whole batch rejected      whole batch rejected
```

**Why.** J10 (Nov 7, `read-only-body.spec.ts`, `not-arrays.test.ts`) says such content reads as no inlines and the note is drawn. #109 (Dec 8) rejected it at the refetch boundary, so the editor never meets it. A fresh device's first sync refetches every note in one batch, so one such note on the server meant no note synced at all. The live run showed it: the note never appeared, and the next spec passed only because this one's `afterAll` deleted it.

**What this keeps.** Nothing unreadable reaches the replica: the editor and the read-only body get arrays, as #109 wanted. They hold what every reader already read: `inlinesIn` turns a non-array into `[]`, and `contentOf` still falls back to `text`. Every other malformed field still rejects the batch.

**Not changed.** The listen feed stores rows without this check, as before. Write replies still reject.

**For the owner.** One malformed row of any other kind still stops a fresh device's whole first sync. Per-row rejection would change #109's rule that an invalid reply never confirms an omitted id as gone, so it is left for you.
