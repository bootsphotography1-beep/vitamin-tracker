import { createDocumentsSync, type DocumentsSync, type DocumentsSyncOptions } from "../../src/lib/sync";

/** The documents sync of an account whose person already answered "Add this iPhone's diary to your account?" (R5-D1LEGACY):
 *  whatever the device held before the account's sync was created is that account's. Older suites that were written for the
 *  pre-R5 "the first account to sign in takes the unowned items" model use this to keep testing what they were about
 *  (merging, deletes, provenance between accounts). Tests of the guest policy itself use `createDocumentsSync` directly. */
export function createAdoptingDocumentsSync(options: DocumentsSyncOptions): DocumentsSync {
  const sync = createDocumentsSync(options);
  sync.adoptGuest();
  return sync;
}
