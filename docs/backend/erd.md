# Bloom ERD (Mermaid)

```mermaid
erDiagram
  auth_users ||--o| profiles : has
  auth_users ||--o| preferences : has
  auth_users ||--o{ consents : grants
  auth_users ||--o{ diary_days : owns
  auth_users ||--o{ custom_foods : owns
  auth_users ||--o{ recommendation_responses : owns
  auth_users ||--o{ guest_migrations : owns
  auth_users ||--o{ account_deletion_jobs : requests

  diary_days ||--o{ diary_entries : contains
  diary_days ||--o| diary_day_totals : has

  food_catalogue_versions ||--o{ foods : contains
  foods ||--o{ food_nutrients : has
  foods ||--o{ food_servings : has

  diary_entries }o--|| foods : "snapshot ref (catalogue)"
  diary_entries }o--|| custom_foods : "snapshot ref (custom)"
```

## Tables
- `profiles(user_id, display_name, locale)`
- `preferences(user_id, diet, exclusions[])`
- `consents(id, user_id, consent_type, version, granted_at, revoked_at)`
- `diary_days(id, owner_id, local_date, timezone, completed_at)`
- `diary_entries(id, owner_id, diary_day_id, client_entry_id, food_ref_type, food_ref_id, food_name, food_qualifier, food_source, fdc_id, catalogue_version, per_100g_snapshot jsonb, servings_snapshot jsonb, grams, meal, added_at, updated_at, edit_version, deleted_at)`
- `diary_day_totals(diary_day_id, owner_id, kcal, totals jsonb, computed_at)`
- `nutrients(id, label, unit, category, daily_value, sort_order)`
- `food_catalogue_versions(id, version, source, source_url, status, created_at, published_at)`
- `foods(id, catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags[], search_tsv)`
- `food_nutrients(food_id, nutrient_id, amount_per_100g nullable)`
- `food_servings(id, food_id, label, grams, sort_order)`
- `food_import_staging(id, batch_id, source, raw_payload jsonb, validation_status, validation_errors, imported_at, processed_at)`
- `custom_foods(id, owner_id, client_entry_id, name, serving_grams, serving_label, ...nutrients nullable, created_at, updated_at, edit_version, deleted_at)`
- `recommendation_responses(id, owner_id, diary_day_id, algorithm_version, input_revision, source_version, payload jsonb, created_at)`
- `guest_migrations(id, user_id, client_migration_id, status, imported_counts, created_at, completed_at)`
- `account_deletion_jobs(id, user_id, status, requested_at, completed_at, error)`
- `audit_log(id, actor_id, action, target_table, target_id, metadata jsonb, created_at)`