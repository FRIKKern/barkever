# 0054 A note Barkever could not read stays as Barkpark has it, read-only

Recorded 2026-12-10 from live e2e run 48502697724. Kept by the Executive after the #132 review. Amends the refetch half of #109.

```
Barkpark row                           here                                   editing
content or children not arrays         drawn as no inlines, raw kept         body read-only;
                                        as _rawBody                           title, tags, notebook,
                                                                              trash still save
title: 42, value: NaN, …               whole batch rejected, as before       n/a
later row with valid content           _rawBody gone                          editable again
```

**Why.** J10 says such content reads as no inlines and the note is drawn. #109 rejected the whole refetch batch instead, so with one such note on Barkpark a fresh device synced no note at all.

**No write-back.** The drawn copy is not the note: one edit to any block sends the whole body, which would put `[]` over the real words. So:

- The replica refuses every body change: autosave, AI accept, tick, Keep this. Replay skips the note and keeps the words in the journal.
- Push never sends `set.body` for it.
- The editor says "This note couldn’t be read. It is kept unchanged on Barkpark."

**Only Barkpark clears the mark.** Only rows Barkpark sends (refetch, feed, write reply) set or clear `_rawBody`; local writes carry it over. A body write's reply is still checked strictly.

**Open.** Any other malformed row still stops a fresh device's first sync.
