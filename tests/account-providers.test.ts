/**
 * Account provider labels: a Google identity says Google, the Apple / email / on-device copy is
 * preserved, and a linked Apple + Google account names both without implying which was last used.
 */
import { describe, expect, it } from "vitest";
import { accountEmailLabel, moreAccountDetail, signInTitle } from "../src/components/more/accountModel";
import type { SyncViewState } from "../src/lib/sync";

const view = (phase: SyncViewState["phase"]) =>
  ({
    phase,
    lastSyncedAt: null,
    moreToPull: false,
    pendingCount: 0,
    blockedCount: 0,
    error: null,
    roundTripConfirmed: false,
    migration: "none",
  }) as unknown as SyncViewState;

describe("Account provider labels", () => {
  it("says Google for a Google identity, and keeps masking the email", () => {
    expect(signInTitle(false, true, true)).toBe("Signed in with Google");
    expect(accountEmailLabel("fin@gmail.com")).toBe("f••••@gmail.com");
  });

  it("preserves the Apple, email and on-device copy when no Google identity is linked", () => {
    expect(signInTitle(true, true)).toBe("Signed in with Apple");
    expect(signInTitle(true, true, false)).toBe("Signed in with Apple");
    expect(signInTitle(false, true)).toBe("Signed in with email");
    expect(signInTitle(false, true, false)).toBe("Signed in with email");
    expect(signInTitle(true, false)).toBe("Signed in");
    expect(signInTitle(false, false)).toBe("Signed in");
    // On-device copy stays "Signed in" even if a Google flag were somehow set.
    expect(signInTitle(false, false, true)).toBe("Signed in");
  });

  it("names both providers for a linked Apple + Google account, without implying which was last used", () => {
    expect(signInTitle(true, true, true)).toBe("Signed in with Apple and Google");
  });

  it("More's Account row passes Google through and keeps the sync copy", () => {
    expect(moreAccountDetail(false, true, view("idle"), true)).toBe("Signed in with Google");
    expect(moreAccountDetail(true, true, view("idle"), true)).toBe("Signed in with Apple and Google");
    expect(moreAccountDetail(true, true, view("syncing"), true)).toBe("Signed in with Apple and Google");
    expect(moreAccountDetail(true, true, view("disabled"), true)).toBe("Signed in with Apple and Google · Not backed up");
    expect(moreAccountDetail(false, true, view("idle"))).toBe("Signed in with email");
    expect(moreAccountDetail(false, false, view("disabled"))).toBe("Signed in · Not backed up");
  });
});
