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
| Test child processes start without inherited model credentials or proxy settings | [own-tmp.mjs](../scripts/own-tmp.mjs#L36) and [Electron E2E launch](../mac/e2e/launch.ts#L22) use the same [environment filter](../mac/src/ai/model-test-env.cjs#L15). The app additionally [allowlists environment variables](../mac/src/ai/provider.ts#L9) when launching a CLI. | [Synthetic credentials and proxy settings are stripped](../scripts/own-tmp.test.mjs#L283). |
| Guarded Node connections to model hosts fail before DNS | [own-tmp.mjs](../scripts/own-tmp.mjs#L46) preloads the [Node socket guard](../mac/src/ai/model-test-network.cjs#L6). Mac E2E launches Electron without `NODE_OPTIONS`. [Electron main imports the guard explicitly](../mac/src/main.ts#L46) for its Node sockets. The guard refuses to load with any proxy setting, rejects provider domains as Barkpark hosts, and ends the process even from a worker. | [Direct connection probes](../scripts/own-tmp.test.mjs#L307) assert refusal before DNS. The [loopback proxy probe](../scripts/own-tmp.test.mjs#L369) verifies that the proxy receives no connection. The [worker probe](../scripts/own-tmp.test.mjs#L414) verifies that the parent test process fails. |
| The app cannot start a real model executable under test | [Provider discovery](../mac/src/ai/serve.ts#L10) limits Mac E2E to the fake directory. The [common spawn path](../mac/src/ai/first-answer.ts#L42) verifies the [registered test executable or fixture digest](../mac/src/ai/test-cli.mjs#L8) before spawning either adapter. | [Unverified and modified binaries are refused](../mac/src/ai.test.ts#L394). |
| Both fake CLIs reject credentials before reading prompts or recording calls | [Fake Claude](../mac/test/fake/claude#L10) and [fake Codex](../mac/test/fake/codex#L10) use the same [credential check](../mac/src/ai/model-test-env.cjs#L18). It catches `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CODEX_API_KEY`, alternate provider keys and token variables, and key-shaped arguments. | [Each fake exits 1](../mac/src/ai.test.ts#L65) with a refusal message and no logged call. Both also answer with clean inputs. |
