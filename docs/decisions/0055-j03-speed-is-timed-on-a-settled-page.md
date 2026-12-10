# 0055 J03 speed is timed on a settled page; P3f compares its identity mark as a value

Recorded 2026-12-10 from live e2e run 48524591110.

```
goto ?n=fx-note-03 ─► title ─► editor editable ─► 500 ms with no long task ─► warm ─► timed queries
                                                   (max 30 s, else the case fails)
```

| J03 note open | run 48502697724 | run 48524591110 |
|---|---|---|
| a | 55 ms | **191 ms** |
| the other 7 queries | 21–40 ms | 22–41 ms |

**J03 rule.** Both speed cases time search only after 500 ms without a long task; with a note open, also after the editor is editable. Bar, p95 and in-page timing are unchanged; the log lists the long tasks seen before timing.

**Why.** Only the first query after the reload moved, and #132 does not touch search or the list. Opening work landed in that window, and with 8 queries p95 is the max.

**P3f rule.** The same-user probe compares what the session reads with what the fixture token wrote as values, not as JSON text, and logs both.

**Why.** Barkpark returns `{"ids":…,"v":1}` for a `{"v":1,"ids":…}` write, so the text never matched and the one-user CI case ran the two-user check.
