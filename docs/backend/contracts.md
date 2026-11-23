# Service / API contracts

## Auth
- Managed Supabase Auth. Email signup requires confirmation. Apple + Google OAuth via Supabase providers.
- Account linking: Supabase's documented default automatically links identities that share the same VERIFIED email address. Our rule — never merge accounts by email unless the app itself wrote that email — is a PRODUCT POLICY choice on our side, not a provider behaviour we can rely on. Whether a documented configuration or policy mechanism exists to prevent Supabase's automatic linking is UNVERIFIED: it must be checked against the live Supabase identity-linking documentation and tested before we depend on it, and no such hook is promised here. Apple private-relay addresses need care in any linking review (a relay address is not a stable identifier and must never auto-merge two accounts). Documentation only; no global provider config change is made here.

## Food catalogue (public read)
- `GET /foods?search=&page=&pageSize=` — published foods only, trigram/FTS search, paginated.
- `GET /foods/:externalId` — published food with nutrients + servings.

## Diary (owner-scoped, auth required)
- `GET /diary-days/:localDate` — day + entries + totals.
- `POST /diary-days` — { localDate, timezone } (idempotent by (owner, localDate)).
- `POST /diary-entries` — { clientEntryId, foodRefType, foodRefId, food snapshot, grams, meal, localDate, timezone } (idempotent by (owner, clientEntryId)).
- `PATCH /diary-entries/:id` — { grams?, meal?, expectedVersion } -> 409 on version conflict.
- `DELETE /diary-entries/:id` — soft delete (deleted_at set), retained for audit/export.

## Custom foods (owner-scoped)
- `GET/POST/PATCH/DELETE /custom-foods`.

## Recommendations
Response contract: see `recommendation-contract.md`. Algorithm versioned; input_revision = hash(day totals + prefs); source_version = catalogue version.

## Guest migration
- `POST /guest-migrations` — explicit, confirmed, idempotent by (user, clientMigrationId). Client sends serialized local state; server validates and imports. Never silent.

## Account deletion
- `POST /account-deletion` — queues job; purge runs async; audit retention minimal.
## Consents (append-only for clients)
- `consents` is append-only for authenticated clients: INSERT + SELECT own rows only; no UPDATE/DELETE client policies.
- Revocation is performed via a service_role/support flow (a new consent row recording revocation), not by mutating or deleting an existing row. This is an intentional design choice for auditability.
