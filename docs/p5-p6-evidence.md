# P5 and P6: stamping evidence

```
J09 passes (#16)
   │
   ▼
lead stamps in Barkpark, pasting the stamp text below
   ├─ P6 task-b3d8101c7701c38a   #22 J06 Plan ─────────── e2e
   │                             #23 off the guerrilla board ─ test-app, test-mac
   └─ P5 task-eb3c2c33d8f6d09a   #19 J07 Ask cites ────── e2e, test-mac
                                 #20 J08 one-step undo ── e2e
                                 #21 no real model ────── test-mac
```

P6 → P5 → P4 wait on J09 (#16). When J09 passes, the lead stamps these criteria in Barkpark (P5 `task-eb3c2c33d8f6d09a`, P6 `task-b3d8101c7701c38a`). The GitHub issues are mirrors (decision 0037). This page lists the test that proves each claim, the CI job that runs it, and text the lead can paste.

Evidence run: nightly `ci` on main at `f96dbb8`, [run 48843380612](https://github.com/FRIKKern/barkever/actions/runs/48843380612) (2026-12-11). In that run `test-app` and `test-mac` passed. The `e2e` job is red for one J03 test (`j03-find.spec.ts:49`), not for any test below: 200 passed, 1 failed. If the lead wants a green `e2e` job, use the next nightly or a dispatch on main and check the same test names.

## Criteria

| Criterion | Test | Job | Last main result |
|---|---|---|---|
| #19 P5: J07 Ask passes, and every answer cites the notes it used | `app/e2e/j07-ask.spec.ts:74` J07 Ask answers from the notes it read, cites each one… · `mac/src/ai.test.ts` citation tests (`a citation must name a note that was sent and quote it`, `Ask requires a source for each sentence in a found answer`, `Ask links every source in the answer…`, `an answer that fails the citation check falls through to codex…`) · `mac/src/ask-cites.test.ts` (new, see below) | `e2e`, `test-mac` | pass: [e2e](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482), [test-mac](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189084285). The new file runs from its merge onward |
| #20 P5: J08 AI Edit passes, including one-step undo | `app/e2e/j08-ai-edit.spec.ts:64` …one undo restores the note · `:126` J08 one Undo restores both accepted changes… · `:256` J08 one undo takes back only the AI change… | `e2e` | pass: [e2e](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482) (all 14 J08 tests) |
| #21 P5: No test can reach a real model; the fake CLIs refuse any call carrying an API key | `mac/src/model-cli-guard.test.ts` (5 tests) · `mac/src/ai.test.ts`: `the fake refuses a call that carries an API key`, `fake claude/codex refuses credentials before reading stdin or recording a call`, `an unverified model executable found before the fakes ends the run…` (#147) | `test-mac` | pass: [test-mac](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189084285), 240/240 |
| #22 P6: J06 Plan passes end to end | `app/e2e/j06-plan.spec.ts` (15 tests, `:98` first) · `app/e2e/j06-tick.spec.ts` (4 tests) | `e2e` | pass: [e2e](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482), all 19 |
| #23 P6: Tasks created by Barkever never appear on the guerrilla bp board | `app/src/server/board-isolation.test.ts:78` (#120) · `app/src/server/board-target.test.ts:101`, `:126` (#146) · `mac/src/mac.test.ts:282` the Mac server refuses to sync with the guerrilla workspace | `test-app`, `test-mac` | pass: [test-app](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189083608) 1057/1057, [test-mac](https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189084285) |

**What #19 adds.** `mac/src/ask-cites.test.ts` runs the real `ask()` against the fake CLIs and checks each returned answer with its own checker, not `checked()` from `ask.ts`. Each citation must name a note that was sent and quote that note's title or text. The answer must mark every citation and only those, and every sentence must carry a marker. It does this for a claude answer, a two-sentence answer and two codex fallbacks. It also sends eight kinds of uncited answer from both fakes: no marker, no citations, a sentence with no marker, an unmarked source, a marker with no citation, a made-up quote, an unsent note and a quote from another note. Each one makes Ask fail, with both providers named, so no such answer reaches the user. Mutation check: when the per-sentence check is dropped from `checked()`, 2 cases fail. When `citedIn` is skipped, 3 cases fail. When the `cites no note` check is dropped, no case fails, because the per-sentence check and the citation-count check already catch an unmarked answer. That check is redundant.

**Limits.** The J07 and J08 web e2e tests stub the Mac bridge in the page. So they prove what the UI shows and stores, not what the model sends. The CI unit tests in `mac/src/ai.test.ts` and `ask-cites.test.ts` cover the bridge side with the fakes. The Electron specs `mac/e2e/ask.spec.ts` and `mac/e2e/ai-edit.spec.ts` drive the real bridge in the app, but no CI job runs them. They must not run on the Studio either. #23 is proved against a fake Barkpark. The limits in `docs/board-isolation.md` apply.

## Stamp text

**#19 (P5, J07 Ask cites every note it used).** `e2e` › `J07 Ask answers from the notes it read, cites each one, says when nothing matches, and has an off switch` passed on main in https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482. `test-mac` passed the `ask()` citation tests in `mac/src/ai.test.ts` and `mac/src/ask-cites.test.ts`. Ask returns no answer unless every sentence is marked and every citation quotes a note that was sent.

**#20 (P5, J08 AI Edit with one-step undo).** `e2e` › `J08 AI Edit shows a diff, writes nothing before accept, stores exactly the accepted change, and one undo restores the note` passed on main in https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482, along with `J08 one Undo restores both accepted changes…` and `J08 one undo takes back only the AI change…`. One undo restores the stored note byte for byte.

**#21 (P5, no real model in tests).** `test-mac` › `mac/src/model-cli-guard.test.ts` and `the fake refuses a call that carries an API key` passed on main in https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189084285 (240/240, guard from #147). A real model CLI or an API key ends the run before any model is called.

**#22 (P6, J06 Plan end to end).** `e2e` › `j06-plan.spec.ts` (15 tests) and `j06-tick.spec.ts` (4 tests) all passed on main in https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189188482. Checklist lines become board cards that open their line, and ticks on the board or in the note reach Barkpark, offline too.

**#23 (P6, never on the guerrilla board).** `test-app` › `a checklist task Barkever creates and ticks lands as a note in barkever/default, never on any bp board` and `…reaches a real HTTP Barkpark only under barkever/default, whatever bp config says` passed on main in https://github.com/FRIKKern/barkever/actions/runs/48843380612/job/150189083608. A Barkever task is a line in a `note`, which is never a `task` row, and it is written only to `barkever/default`.
