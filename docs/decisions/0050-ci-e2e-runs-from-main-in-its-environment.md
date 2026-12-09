# 0050 CI e2e runs from main, inside the e2e environment

Recorded 2026-12-10 from the fleet Executive, relaying the owner's delegate Pelle. Not an owner signature. Supersedes the e2e reservation in [0040](0040-github-checks-every-push.md).

```
pull request, staging ─► e2e-gate: "e2e skipped" in the summary   no secrets
main: push, 02:17 UTC nightly, dispatch
  └─► e2e-gate ─► e2e         environment e2e: deploys from main only, no admin bypass
        secrets   one missing fails the run before anything is made
        name      e2e-<utc stamp>-<run id><attempt>
        guard     token reads barkever-test (2xx); token and session get 403 or 404 on production
        suite     pnpm --filter @barkever/app e2e in barkever-test/default
        drop      if: always(): the run dataset and its probe-p3g twin, 4 min each
```

Dec 10, 2026: Executive (relaying the owner's delegate Pelle) lifted the reservation for CI e2e, scoped to the `e2e` environment (main plus nightly only), the test workspace `barkever-test`, and datasets cleaned up after every run.

**Secrets.** Only in the `e2e` environment, none at repo level. The token belongs to a synthetic user who is admin of `barkever-test` alone: seeding writes schemas and deleting drops datasets.

**404.** Guerrilla answers a non-member with 404, so every production guard takes 403 or 404 and stops on anything else.

**A missing secret fails.** Inside the environment it is a mistake, and a quiet skip hid e2e for a month.

**Push to main is rare.** Promote moves main with the job token, which starts no run, so the nightly and a dispatch carry e2e.

**Not verified.** A live run: the test login is not provisioned yet.
