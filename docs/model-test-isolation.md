# P5 model test isolation

```text
Ask (J07) / AI Edit (J08) → Electron IPC → Claude Agent SDK → claude
                                        ↘ fallback → codex exec --json

Unit tests → registered fake executables
Mac E2E    → selected fake directory + fixture digests
Node tests → loopback or the Barkpark E2E host
```

Both features use the same provider adapters through [Electron IPC](../mac/src/main.ts#L64). The [Claude adapter](../mac/src/ai/claude.ts#L1) uses the Agent SDK with the installed Claude CLI. The [Codex adapter](../mac/src/ai/codex.ts#L14) spawns `codex exec` directly and links the owner's `auth.json` into its temporary home. The CLIs own the provider HTTP requests and use the owner's Claude or ChatGPT login. The app has no direct model HTTP client. The [F04 benchmark](../mac/scripts/f04.ts#L87) also uses the Claude Agent SDK and runs manually outside the test suite.

| Guarantee | Where it runs | CI evidence |
| --- | --- | --- |
| Test child processes start without inherited model credentials | [own-tmp.mjs](../scripts/own-tmp.mjs#L36) and [Electron E2E launch](../mac/e2e/launch.ts#L22) use the [credential filter](../mac/test/fake/model-test-env.cjs#L1). The app additionally [allowlists environment variables](../mac/src/ai/provider.ts#L9) when launching a CLI. | [Synthetic env values are stripped](../scripts/own-tmp.test.mjs#L281). |
| Attempts to connect directly to model hosts fail before DNS | [own-tmp.mjs](../scripts/own-tmp.mjs#L46) preloads the [Node socket guard](../mac/src/ai/model-test-network.cjs#L11). It allows loopback and the configured Barkpark E2E host, and it refuses provider domains even if supplied as the Barkpark host. | [OpenAI HTTPS and Anthropic socket probes](../scripts/own-tmp.test.mjs#L303) assert exit 1 and never call the supplied DNS lookup. The lookup stubs prevent real DNS even if the guard regresses. |
| The app cannot start a real model executable under test | [Provider discovery](../mac/src/ai/serve.ts#L10) limits Mac E2E to the fake directory. The [common spawn path](../mac/src/ai/first-answer.ts#L42) verifies the [registered test executable or fixture digest](../mac/src/ai/test-cli.mjs#L8) before spawning either adapter. | [Unverified and modified binaries are refused](../mac/src/ai.test.ts#L385). |
| Both fake CLIs reject credentials before reading prompts or recording calls | [Fake Claude](../mac/test/fake/claude#L10) and [fake Codex](../mac/test/fake/codex#L10) use the same [credential check](../mac/test/fake/model-test-env.cjs#L14). It catches `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CODEX_API_KEY`, alternate provider keys and token variables, and key-shaped arguments. | [Each fake exits 1](../mac/src/ai.test.ts#L60) with a refusal message and no logged call. Both also answer with clean inputs. |
