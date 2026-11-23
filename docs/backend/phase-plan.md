# Backlog / phase plan

## Phase 0 — local scaffold (this change)
- Migrations, RLS, seed (28 USDA foods), config, docs, backend types/validation/adapters, tests.

## Phase 1 — auth wiring (web)
- Supabase client in frontend (anon key), email signup/confirm, Apple/Google OAuth, session handling, signout privacy purge. (No UI change yet; design in progress.)

## Phase 2 — data sync
- Replace localStorage-only persistence with account-backed diary/custom foods/preferences; guest migration flow (explicit).

## Phase 3 — ingestion pipeline
- Raw staging validation, idempotent upsert, versioning, curation, FTS/trigram search, USDA caching/rate-limit/licensing notes.

## Phase 4 — recommendations service
- Server-side recommendation computation honoring contract; algorithm_versioning.

## Phase 5 — privacy & deletion
- Export/delete, account-deletion job, audit retention, signout purge.

## Phase 6 — native iOS
- After web version reviewed/tested.