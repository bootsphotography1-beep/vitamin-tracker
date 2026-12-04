# S-02-FINALCHECK · independent tester of S-02-R3 (commit b94ab48) · verification only

**Outcome:** done. F3–F6 pass on every case tested. Two NEW open findings, written as `it.fails` with a FINDING comment (both in the mirror-of-F3 / residual-race family). Not fixed (ticket is verification only).

**Changed paths:** `tests/sync-wiring-final.test.tsx` (new, 7 tests: 5 pass, 2 open `it.fails`), `tests/e2e/web-sync-final.spec.ts` (new, 1 test), this report. No `src/` edits.

**Commands and results**
- `npx vitest run` on sync-wiring, sync-wiring-verify, sync-wiring-retest, sync-wiring-final, sync-core, sync-outbox, auth-refresh, auth-guest-gate, sync-status-ui, deferred-screen-sync → 10 files, 262 passed.
- `npm run typecheck` → exit 0.
- `E2E_PORT=5249 E2E_OUTPUT_DIR=test-results/pw-S02FC` (hosted test config for web-sync-guest, -verify, -retest, -final) → 6 passed.
- Open findings reproduced by running the `it.fails` bodies as plain `it`: FC-1 fails with `['a-food','b-food']` not excluding `b-food`; FC-2 fails with `grams 150` instead of `300`.

**Verdict on the rewritten R3 test** ("…is NOT overridden; re-signing device reports conflict"): legitimate consequence of fixing F5, not a weakening. Once the signed-out edit is no longer overwritten, B has nothing to be told. The rewrite keeps the conflict visible (A gets `onOverridden`, `signedOutChanges.conflicts: 1`) and still asserts B's row survives.

**Adversarial cases**
- (a) revocation path (stop + retain, no `signOut()`): provenance recorded, A's rows never reach B. PASS.
- (b) tab killed as A with an unpushed edit, A reopened later, B signs in: no A rows or A ids in B's requests. PASS.
- (c) read-then-push race: see FC-2.
- (d) stale second tab + reload: journaled delete survives, edit and delete both sent. PASS.
- (e) guest zero network, e2e incl. reload: PASS.
- (f) snapshot and journal hold no token (unit + e2e): PASS.

**Findings (open)**

| ID | Sev | Test | Expected | Actual |
|---|---|---|---|---|
| FC-1 | High (privacy, mirror of F3) | `(b) … B's tab killed, no sign-out, A signs in again` | B's row never pushed to A | `b-food` pushed to A's account. Provenance is only written at sign-out; A's surviving "live" shadow enqueues every unknown row. |
| FC-2 | High (residual race) | `(c) read-then-push race` | Other device's newer edit not overwritten | Grams 300 (other device) overwritten by 150. The GET→PATCH window is wide enough to override. R3 already names this residual. |

**Caveats:** harness copied, not shared; in-memory double, not real Supabase. Commit author: ticket says Opus 5.5 trailer; committed with the Haiku 5.5 trailer per the session attribution rule.

**Design choices:** none (no UI). **Open issues:** FC-1, FC-2 (both need `src/lib/sync` changes outside this ticket).
