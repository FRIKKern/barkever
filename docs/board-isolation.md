# Barkever tasks stay off the bp board

```
[ ] line in a note
   │ push.ts:31          {create: {_type: 'note', body: {blocks: [list {task: true}]}}}
   ▼
sync.ts:15-25,54-56   only note/notebook; a patch only in the shape push.ts emits
   ▼
barkpark.ts:5          only /v1/data/{query,mutate,listen} and /v1/prefs; /v1/tasks refused
   ▼
config.ts:5,25         /w/barkever/p/default/v1/data/mutate/<dataset>
   ▼
Barkpark stores a document with type "note" in workspace barkever

bp board (bp task ls, flat GET /v1/tasks)
   └─ TasksController.do_index: where d.type == "task", narrowed to the caller's workspace and project
      ✗ a note is never type "task", so a checklist line can never be a row
```

**Where membership is decided.** On the Barkpark server. The bp board is `GET /v1/tasks`, served by `TasksController.index`. It lists only documents whose `type` is `"task"` ([tasks_controller.ex:806](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/controllers/tasks_controller.ex#L806)), narrowed to the workspace and project in scope ([:763-764](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/controllers/tasks_controller.ex#L763-L764)). bp calls the flat route, so that scope comes from the bp token's workspace, or the Default workspace when the token has none ([router.ex:69-73](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/router.ex#L69-L73)). A personal token with no workspace and no read access to Default gets a 403, not a board. Twin suppression ([:810](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/controllers/tasks_controller.ex#L810), [:871](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/controllers/tasks_controller.ex#L871)) only hides `task` rows that share an id. It never adds a row. With no `dataset` parameter the listing spans every dataset ([:871](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark_web/controllers/tasks_controller.ex#L871)). So the dataset does not keep anything off the board. The document type does.

**Why Barkever can't put one there.** A Barkever task is a checklist line inside a `note` ([0031](decisions/0031-tasks-live-in-the-note.md), [0006](decisions/0006-app-tasks-separate.md)). The type is fixed when Barkever writes the note:

| Layer | Holds | Where |
|---|---|---|
| Create | every note is created as `_type: 'note'` | `app/src/sync/push.ts:31` |
| Sync gate | writes only `note`/`notebook`. A patch may only carry `id`, `type`, `set`, `unset` and `ifRevisionID`, with plain top-level field names: no `_` field, no path, no `insert`, `setIfMissing`, `inc` or `diffMatchPatch` | `app/src/server/sync.ts:11`, `:15-25`, `:54-56` |
| Transport | no request outside `/v1/data/*` and `/v1/prefs`, so no `/v1/tasks` | `app/src/server/barkpark.ts:5`, `:27` |
| Workspace | always `barkever/default`, never `guerrilla`. `BARKPARK_WORKSPACE` or `BARKPARK_PROJECT` set to anything else stops the server. bp's own config and env (`~/.config/bp`, `BP_*`) are never read | `app/src/server/config.ts:12-17` |
| Mac app | passes only named `BARKPARK_*` keys to the server and none to AI children | `mac/src/server-env.ts:3`, `mac/src/ai/provider.ts:9` |
| Server | a patch can't change `_type` either: it is a reserved key | barkpark [envelope.ex:98](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark/content/envelope.ex#L98), [mutations.ex:2041](https://github.com/FRIKKern/barkpark/blob/6343b4dee5caa7cff8aad6254575cd98fe112cf7/api/lib/barkpark/content/mutations.ex#L2041) |

The type check alone keeps a line off the board, even if the bp board's workspace were `barkever`.

**Proof.** `app/src/server/board-isolation.test.ts` creates a checklist through Barkever's own path (`fromMarkdown` → `createNote` → `editBody` → `push` → `pushMutations` → `mutate` → `bpFetch`), ticks it, and pushes again against a fake Barkpark. `pushMutations` is the chaos shim (`app/src/chaos/fake-remote.ts`), which calls the real `mutate` directly, so the server-function hop over HTTP isn't exercised. The fake stores what it is sent and lists a board the way `do_index` does. The line shows on Barkever's tasks board. It is missing from the bp board for `guerrilla`, `default` and `barkever`. A real `task` row in the same store does show, so the filter is not empty by accident. The other tests show that a task create, a retype patch and every `insert` anchor form stop before any fetch. A transport-fidelity check sends a hand-built patch fixture and compares the JSON that reaches fetch, nested `_key`, `_ref`, `_weak` and `_type` values included. A write the gate refuses is held: its edit stays local, it shows in the stuck list (`failed`, never retried), and the next edit to that note clears the hold and sends again. An empty cached revision is still sent, as on staging.

**Every path that writes to Barkpark.**

| Path | Writes | Held by |
|---|---|---|
| J06 Plan: a checklist line, created or ticked | `note` | the rows above |
| Notebooks, trash, restore | `note`, `notebook` | the same sync gate and transport |
| Pinned and recent lists | `/v1/prefs` | transport, fixed workspace |
| AI ask and edit | nothing directly. An accepted diff becomes a note edit | Claude runs with no tools. Codex runs read-only. Neither gets `BP_*` |
| Sign-in | `/v1/auth` on the origin, never a board | `app/src/server/session.ts`, `browser-sign-in.ts` |
| `scripts/seed-fixtures.mjs` (dev) | fixture `note` and `notebook` | `barkparkConfig` with no workspace, so `barkever` |
| `scripts/roadmap.mjs` (repo tooling) | nothing in Barkpark. `bp task get` only reads | — |

`app/src/server/board-target.test.ts` plants a guerrilla board in a fake `~/.config/bp`, `~/.config/barkpark` and `BP_*`. It creates and ticks a checklist against a fake Barkpark on a free local port, and every request names `/w/barkever/p/default`. A guerrilla `BARKPARK_WORKSPACE`, `BARKPARK_PROJECT`, URL path or dataset is refused before the server sees a request. `app/src/server/task-isolation.test.ts` and `mac/src/mac.test.ts` hold the exact match: `Guerrilla`, `GUERRILLA`, padded, blank and look-alike spellings of either name stop sync before any fetch, also after the Mac app trims them, and so does an E2E flag other than `1`.

**Limits.** The fake board models only the predicates these fixtures touch: type, workspace and project, across every dataset. It leaves out twin collapse, drafts and the other filters. Its patch handler only merges `set`: it doesn't apply `unset` or check `ifRevisionID`. It can't catch a Barkpark regression; Barkpark's own tests cover `do_index`.

**Not run live.** The E2E token is bound to `barkever-test` and is refused outside its test datasets (`app/src/server/e2e-isolation.ts`). Reading the guerrilla bp board would need a bp credential that CI doesn't have.
