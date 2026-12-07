# J10 rival B · Five seconds after acknowledgement

```
Ack or matching SSE → persist field timestamps in IndexedDB
                 remote overwrite ≤ 5 s → keep the previous field as a copy
                 remote overwrite > 5 s → take the remote field
```

B preserved every immediate blind edit and the blind signed restore 5/5. It created an unwanted copy for a signed, CAS-fenced overwrite 5/5 and missed the same blind overwrite 5/5 when it arrived after the window. Body timestamps are per field. The copier records the overwritten blocks by ID.

Both variants used production builds of the app and the same Chrome probe driver, with independent browser contexts per trial. The loopback backend serves synthetic notes, enforces `ifRevisionID`, exposes snapshots and streams revisioned mutations. Chrome loads the Barkpark canvas assets through the fixture. Studio/API writes and the signed restore run against fixture notes. The short-delay probes send the overwrite about 140 ms after the local outbox clears on an acknowledged revision. All preservation assertions use exact values from the converged backend note or from a copy for that field.

| Chrome probe against the fixture backend | B · 5-second window | C · signed-version guard |
|---|---:|---:|
| R3 · pause after the acknowledged title key | 5/5 | 5/5 |
| R3b · type again during the hold | 5/5 | 5/5 |
| Two tabs · title edited from each tab | 5/5 | 5/5 |
| Reload during the title hold | 5/5 | 5/5 |
| Switch note during the title hold | 5/5 | 5/5 |
| Blind body patch | 5/5 | 5/5 |
| Blind tag patch | 5/5 | 5/5 |
| Blind notebook patch | 5/5 | 5/5 |
| Blind restore of a valid older signed version | 5/5 | 0/5 |
| R8 · combined remote title/body, full typed title survives | 5/5 | 5/5 |
| Causal signed overwrite · no copy expected | 0/5 | 5/5 |
| Blind overwrite past five seconds | 0/5 | 5/5 |

Run C from the branch root, then apply B's patch in a disposable checkout to run the same matrix.

```sh
pnpm install --frozen-lockfile
pnpm -r build
node scripts/heavy.mjs node --experimental-strip-types app/e2e/j10/blind-probe.ts signed 5

git apply spikes/j10-blind-write/window.patch
pnpm -r build
node scripts/heavy.mjs node --experimental-strip-types app/e2e/j10/blind-probe.ts window 5
```

The [decision](../../docs/decisions/0049-keep-signed-edits-after-blind-writes.md) records the full matrix and Barkpark's remaining base-revision work.
