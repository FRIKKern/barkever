# 0054 A field Barkever could not read stays as Barkpark has it, and its note still syncs

Recorded 2026-12-10 from live e2e run 48502697724. Kept by the Executive after the #132 review. Amended 2026-12-10: every field, not only the body.

```
Barkpark row (refetch, feed, write reply)
  field reads ───────► stored as sent
  field does not ────► placeholder here, raw value kept in _raw[field]
                       note shows "This note couldn’t be read. It is kept unchanged on Barkpark."
                         ├─ edit another field ─► saves; the patch never names the bad field
                         └─ edit the bad field ─► refused here
  queued edit touching a bad field ─► push holds it whole, note read-only, until a row reads
```

| Malformed | Placeholder | Read-only |
|---|---|---|
| title, tags, notebook, trashed | absent | that field |
| body | no inlines where that reads, else absent | body: autosave, AI, tick, Keep this |
| links, conflicts, by | absent | whole note: any write rewrites them; push never re-signs |
| `_updatedAt`, notebook fields | absent | nothing |

**Rule.** Per-note tolerance, never whole-batch rejection: only a reply wrong as a reply (no id, type or revision, unasked id, duplicate, wrong length) fails its batch. Never write back a placeholder and never send part of a held edit. Only a row from Barkpark that reads clears `_raw`, including a write's clean reply after a newer local edit; a write's reply is strict for the fields it sent.

**Why.** A fresh device refetches every note in one batch, so one malformed note meant no note synced.

**#109, superseded in part.** 2026-12-10: its whole-batch rejection of a malformed note, in refetch and write replies, is superseded here.
