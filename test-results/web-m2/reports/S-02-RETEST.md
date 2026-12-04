# S-02-RETEST · independent retest of S-02-R2 (commit 39ae059)

**Outcome:** done. F1 and F2 are closed. Four new findings, written as `it.fails` with a FINDING comment: F3 (High, privacy), F4 (High), F5 (Medium), F6 (High).

**Changed paths:** `tests/sync-wiring-retest.test.tsx` (new, 29 tests), `tests/e2e/web-sync-retest.spec.ts` (new, 2 tests). No `src/` edits.

**Commands and results**
- `git show 39ae059 -- tests/sync-wiring-verify.test.tsx`: the two flipped tests changed only `it.fails`→`it` and their comments; assertion bodies unchanged. `tests/sync-wiring.test.tsx`: additions only (+234).
- `npx vitest run` on sync-wiring, sync-wiring-verify, sync-wiring-retest, auth-refresh, sync-core, sync-outbox → 6 files, 213 passed.
- `E2E_PORT=5246 E2E_OUTPUT_DIR=test-results/pw-S02RT` with `VITE_SUPABASE_URL=https://sync-test.invalid VITE_SUPABASE_ANON_KEY=anon-test-key`: guest, verify, multi-tab, retest → 11 passed, 0 skipped.
- `npm run typecheck` → exit 0 (note: tsconfig includes only `src`, so the new test files are not typechecked).

**F1 / F2 closure:** closed for the cases tested. Same-account re-sign-in after edits, removals, adds, custom-food edits and deletes, and queued changes all reach the account, including across a second offline sign-out. Snapshot is token-free (JWT-shaped token scanned, both unit and e2e). Sign-out clears every owner key except the snapshot.

**Findings (open, `it.fails`)**

| ID | Sev | Finding | Cause / status |
|---|---|---|---|
| F3 | High (privacy) | Row entered while signed in as account B is pushed to account A when A signs in again | Catch-up path with an empty shadow sends every device row as new. Not changed by R2. |
| F4 | High | Diary replaced by an older copy sharing ONE row soft-deletes the rest of the account | Guard only checks "at least one row survives". New in R2. |
| F5 | Medium | Re-sent signed-out edit (stamped at re-sign-in time) overwrites a NEWER edit from another device; A reports "carried 1 edit" with no override | New in R2. Equal edit_version + later stamp wins CAS. Verified: server 150 v2, B's 200 lost. |
| F6 | High | Removal while signed out deletes a row another device edited after sign-out | Same cause as F5. |

Mitigation for F5: the device that made the newer edit is told via `onOverridden` on its next pull (tested, passes). The re-signing device is not.

**Caveats / unverified:** harness copied from `sync-wiring-verify`, not shared. Not run against real Supabase. Recommended fix for F5/F6: carried edits should compare-and-set against their base edit_version rather than stamp the re-sign-in time, so a concurrent remote change becomes a reported conflict.

**Design choices:** none (no UI).

**Open issues:** F3–F6 above, all outside this ticket's allowlist.
