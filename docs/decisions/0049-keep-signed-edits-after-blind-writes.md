# 0049 Keep signed edits after a blind write

```
My signed revision → unsigned overwrite → remote stays current
                               └──────────→ overwritten fields in a kept version
```

**Decision.** When an unsigned remote version replaces one this device signed, keep its overwritten title, blocks, tags or notebook. Queue the copy atomically with the remote revision so any tab can finish syncing it.

**Probes.** Both guards passed R3, R3b, two tabs, reload, note switch, body, tags, notebook and R8 at 5/5. C also passed the late blind overwrite and made zero copies for a causal signed overwrite. B missed the late write and copied the causal write. Blind restore passed 5/5 with B and 0/5 with C. See the [full matrix and B patch](../../spikes/j10-blind-write/REPORT.md).

**Remaining signal.** A restore can carry a valid older signature. Barkpark must persist the request's checked revision as `baseRev` on frames and `_baseRev` on documents, including restore results and refetches. Null means no base supplied. An absent field denotes legacy history. `previousRev` records the replaced revision in both cases. [Barkpark task-a563535e992a3647](https://github.com/FRIKKern/barkpark/issues/24995).

Task [task-22cbebb66c870ff3](https://github.com/FRIKKern/barkpark/issues/24824).
