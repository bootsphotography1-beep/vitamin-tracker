-- Seed: nutrients + 28 verified USDA SR Legacy foods.
-- Catalogue version: usda-sr-legacy-2018-04-v1 (status 'published' for local dev).

insert into public.nutrients (id, label, unit, category, daily_value, sort_order) values
  ('energy', 'Energy', 'kcal', 'highlighted', null, 0),
  ('protein', 'Protein', 'g', 'highlighted', 50, 1),
  ('fiber', 'Fiber', 'g', 'highlighted', 28, 2),
  ('calcium', 'Calcium', 'mg', 'minerals', 1300, 3),
  ('iron', 'Iron', 'mg', 'minerals', 18, 4),
  ('magnesium', 'Magnesium', 'mg', 'minerals', 420, 5),
  ('vitaminC', 'Vitamin C', 'mg', 'vitamins', 90, 6),
  ('vitaminD', 'Vitamin D', 'mcg', 'vitamins', 20, 7),
  ('vitaminB12', 'Vitamin B12', 'mcg', 'vitamins', 2.4, 8),
  ('folateDfe', 'Folate', 'mcg DFE', 'vitamins', 400, 9)
on conflict (id) do nothing;

insert into public.food_catalogue_versions (version, source, source_url, status, published_at)
values ('usda-sr-legacy-2018-04-v1', 'usda-sr-legacy-csv', 'https://fdc.nal.usda.gov/download-datasets', 'published', now())
on conflict (version) do nothing;

-- Rolled oats, dry
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173904', 173904, 'Rolled oats, dry', 'dry', 'usda', '{}'::text[], to_tsvector('simple', 'Rolled oats, dry'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'energy', 379),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'protein', 13.15),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'fiber', 10.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'calcium', 52),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'iron', 4.25),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'magnesium', 138),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'), 'folateDfe', 32)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (40 g)', 40, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (40 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173904'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Oatmeal, cooked with water
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173905', 173905, 'Oatmeal, cooked with water', 'cooked', 'usda', '{}'::text[], to_tsvector('simple', 'Oatmeal, cooked with water'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'energy', 71),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'protein', 2.54),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'fiber', 1.7),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'calcium', 9),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'iron', 0.9),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'magnesium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'), 'folateDfe', 6)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (234 g)', 234, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (234 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173905'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Oat bran, raw
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-168872', 168872, 'Oat bran, raw', 'raw', 'usda', '{}'::text[], to_tsvector('simple', 'Oat bran, raw'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'energy', 246),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'protein', 17.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'fiber', 15.4),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'calcium', 58),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'iron', 5.41),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'magnesium', 235),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'), 'folateDfe', 52)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (31 g)', 31, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (31 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168872'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Brown rice, cooked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-169704', 169704, 'Brown rice, cooked', 'cooked', 'usda', '{}'::text[], to_tsvector('simple', 'Brown rice, cooked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'energy', 123),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'protein', 2.74),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'fiber', 1.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'calcium', 3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'iron', 0.56),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'magnesium', 39),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'), 'folateDfe', 9)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (195 g)', 195, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (195 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169704'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Lentils, cooked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-172421', 172421, 'Lentils, cooked', 'boiled', 'usda', '{}'::text[], to_tsvector('simple', 'Lentils, cooked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'energy', 116),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'protein', 9.02),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'fiber', 7.9),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'calcium', 19),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'iron', 3.33),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'magnesium', 36),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'vitaminC', 1.5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'), 'folateDfe', 181)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (99 g)', 99, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (99 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172421'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Black beans, cooked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173735', 173735, 'Black beans, cooked', 'boiled', 'usda', '{}'::text[], to_tsvector('simple', 'Black beans, cooked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'energy', 132),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'protein', 8.86),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'fiber', 8.7),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'calcium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'iron', 2.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'magnesium', 70),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'), 'folateDfe', 149)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (86 g)', 86, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (86 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173735'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Chickpeas, cooked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173757', 173757, 'Chickpeas, cooked', 'boiled', 'usda', '{}'::text[], to_tsvector('simple', 'Chickpeas, cooked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'energy', 164),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'protein', 8.86),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'fiber', 7.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'calcium', 49),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'iron', 2.89),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'magnesium', 48),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'vitaminC', 1.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'), 'folateDfe', 172)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (82 g)', 82, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (82 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173757'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Plain yogurt
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170886', 170886, 'Plain yogurt', 'plain, low-fat', 'usda', '{dairy}'::text[], to_tsvector('simple', 'Plain yogurt'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'energy', 63),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'protein', 5.25),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'calcium', 183),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'iron', 0.08),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'magnesium', 17),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'vitaminC', 0.8),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'vitaminB12', 0.56),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'), 'folateDfe', 11)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (170 g)', 170, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (170 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170886'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Milk, low-fat 1%
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170872', 170872, 'Milk, low-fat 1%', 'fluid', 'usda', '{dairy}'::text[], to_tsvector('simple', 'Milk, low-fat 1%'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'energy', 42),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'protein', 3.37),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'calcium', 125),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'iron', 0.03),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'magnesium', 11),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'vitaminD', 1.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'vitaminB12', 0.47),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'), 'folateDfe', 5)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Cup (245 g)', 245, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Cup (245 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170872'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Cheddar cheese
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173414', 173414, 'Cheddar cheese', null, 'usda', '{dairy}'::text[], to_tsvector('simple', 'Cheddar cheese'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'energy', 403),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'protein', 22.87),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'calcium', 710),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'iron', 0.14),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'magnesium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'vitaminD', 0.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'vitaminB12', 1.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'), 'folateDfe', 27)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Slice (28 g)', 28, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Slice (28 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173414'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Egg, hard-boiled
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173424', 173424, 'Egg, hard-boiled', null, 'usda', '{eggs}'::text[], to_tsvector('simple', 'Egg, hard-boiled'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'energy', 155),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'protein', 12.58),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'calcium', 50),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'iron', 1.19),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'magnesium', 10),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'vitaminD', 2.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'vitaminB12', 1.11),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'), 'folateDfe', 44)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 large (50 g)', 50, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 large (50 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173424'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Chicken breast, roasted
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-171477', 171477, 'Chicken breast, roasted', null, 'usda', '{meat}'::text[], to_tsvector('simple', 'Chicken breast, roasted'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'energy', 165),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'protein', 31.02),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'calcium', 15),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'iron', 1.04),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'magnesium', 29),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'vitaminD', 0.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'vitaminB12', 0.34),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'), 'folateDfe', 4)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (85 g)', 85, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (85 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171477'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Light tuna, canned in water
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-171986', 171986, 'Light tuna, canned in water', 'drained', 'usda', '{fish}'::text[], to_tsvector('simple', 'Light tuna, canned in water'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'energy', 116),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'protein', 25.51),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'fiber', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'calcium', 11),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'iron', 1.53),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'magnesium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'vitaminD', null),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'vitaminB12', 2.99),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'), 'folateDfe', 4)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (85 g)', 85, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (85 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171986'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Banana
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-173944', 173944, 'Banana', 'raw', 'usda', '{}'::text[], to_tsvector('simple', 'Banana'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'energy', 89),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'protein', 1.09),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'fiber', 2.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'calcium', 5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'iron', 0.26),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'magnesium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'vitaminC', 8.7),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'), 'folateDfe', 20)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (118 g)', 118, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (118 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-173944'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Apple, with skin
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-171688', 171688, 'Apple, with skin', 'raw', 'usda', '{}'::text[], to_tsvector('simple', 'Apple, with skin'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'energy', 52),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'protein', 0.26),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'fiber', 2.4),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'calcium', 6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'iron', 0.12),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'magnesium', 5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'vitaminC', 4.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'), 'folateDfe', 3)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (182 g)', 182, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (182 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171688'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Orange
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-169097', 169097, 'Orange', 'raw', 'usda', '{}'::text[], to_tsvector('simple', 'Orange'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'energy', 47),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'protein', 0.94),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'fiber', 2.4),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'calcium', 40),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'iron', 0.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'magnesium', 10),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'vitaminC', 53.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'), 'folateDfe', 30)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (131 g)', 131, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (131 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169097'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Strawberries, raw
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-167762', 167762, 'Strawberries, raw', null, 'usda', '{}'::text[], to_tsvector('simple', 'Strawberries, raw'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'energy', 32),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'protein', 0.67),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'fiber', 2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'calcium', 16),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'iron', 0.41),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'magnesium', 13),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'vitaminC', 58.8),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'), 'folateDfe', 24)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (144 g)', 144, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (144 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-167762'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Broccoli, cooked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-169967', 169967, 'Broccoli, cooked', 'boiled', 'usda', '{}'::text[], to_tsvector('simple', 'Broccoli, cooked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'energy', 35),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'protein', 2.38),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'fiber', 3.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'calcium', 40),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'iron', 0.67),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'magnesium', 21),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'vitaminC', 64.9),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'), 'folateDfe', 108)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (91 g)', 91, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (91 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-169967'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Spinach, raw
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-168462', 168462, 'Spinach, raw', null, 'usda', '{}'::text[], to_tsvector('simple', 'Spinach, raw'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'energy', 23),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'protein', 2.86),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'fiber', 2.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'calcium', 99),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'iron', 2.71),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'magnesium', 79),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'vitaminC', 28.1),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'), 'folateDfe', 194)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Cup (30 g)', 30, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Cup (30 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168462'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Carrots, raw
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170393', 170393, 'Carrots, raw', null, 'usda', '{}'::text[], to_tsvector('simple', 'Carrots, raw'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'energy', 41),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'protein', 0.93),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'fiber', 2.8),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'calcium', 33),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'iron', 0.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'magnesium', 12),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'vitaminC', 5.9),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'), 'folateDfe', 19)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (61 g)', 61, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (61 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170393'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Sweet potato, baked
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-168483', 168483, 'Sweet potato, baked', 'in skin', 'usda', '{}'::text[], to_tsvector('simple', 'Sweet potato, baked'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'energy', 90),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'protein', 2.01),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'fiber', 3.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'calcium', 38),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'iron', 0.69),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'magnesium', 27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'vitaminC', 19.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'), 'folateDfe', 6)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (114 g)', 114, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (114 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-168483'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Potato, baked with skin
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170093', 170093, 'Potato, baked with skin', null, 'usda', '{}'::text[], to_tsvector('simple', 'Potato, baked with skin'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'energy', 93),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'protein', 2.5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'fiber', 2.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'calcium', 15),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'iron', 1.08),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'magnesium', 28),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'vitaminC', 9.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'), 'folateDfe', 28)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 medium (173 g)', 173, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 medium (173 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170093'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Almonds
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170567', 170567, 'Almonds', 'raw', 'usda', '{treeNuts}'::text[], to_tsvector('simple', 'Almonds'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'energy', 579),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'protein', 21.15),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'fiber', 12.5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'calcium', 269),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'iron', 3.71),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'magnesium', 270),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'), 'folateDfe', 44)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Handful (28 g)', 28, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Handful (28 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170567'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Peanut butter, smooth
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-172470', 172470, 'Peanut butter, smooth', 'without salt', 'usda', '{peanuts}'::text[], to_tsvector('simple', 'Peanut butter, smooth'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'energy', 598),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'protein', 22.21),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'fiber', 5),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'calcium', 49),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'iron', 1.74),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'magnesium', 168),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'), 'folateDfe', 87)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '2 tbsp (32 g)', 32, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '2 tbsp (32 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172470'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Whole-wheat bread
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-172688', 172688, 'Whole-wheat bread', 'commercially prepared', 'usda', '{gluten}'::text[], to_tsvector('simple', 'Whole-wheat bread'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'energy', 252),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'protein', 12.45),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'fiber', 6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'calcium', 161),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'iron', 2.47),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'magnesium', 75),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'vitaminC', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'), 'folateDfe', 42)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '1 slice (43 g)', 43, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '1 slice (43 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172688'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Tofu, firm
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-172475', 172475, 'Tofu, firm', 'calcium sulfate', 'usda', '{}'::text[], to_tsvector('simple', 'Tofu, firm'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'energy', 144),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'protein', 17.27),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'fiber', 2.3),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'calcium', 683),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'iron', 2.66),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'magnesium', 58),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'vitaminC', 0.2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'), 'folateDfe', 29)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Serving (126 g)', 126, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Serving (126 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-172475'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Sunflower seed kernels
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-170562', 170562, 'Sunflower seed kernels', 'dried', 'usda', '{}'::text[], to_tsvector('simple', 'Sunflower seed kernels'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'energy', 584),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'protein', 20.78),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'fiber', 8.6),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'calcium', 78),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'iron', 5.25),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'magnesium', 325),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'vitaminC', 1.4),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'), 'folateDfe', 227)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Handful (28 g)', 28, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Handful (28 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-170562'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');

-- Avocado, raw
insert into public.foods (catalogue_version_id, external_id, fdc_id, name, qualifier, source, tags, search_tsv)
values ((select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1'), 'usda-171705', 171705, 'Avocado, raw', null, 'usda', '{}'::text[], to_tsvector('simple', 'Avocado, raw'))
on conflict (catalogue_version_id, external_id) do nothing;
insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'energy', 160),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'protein', 2),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'fiber', 6.7),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'calcium', 12),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'iron', 0.55),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'magnesium', 29),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'vitaminC', 10),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'vitaminD', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'vitaminB12', 0),
  ((select id from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'), 'folateDfe', 81)
on conflict (food_id, nutrient_id) do update set amount_per_100g = excluded.amount_per_100g;
insert into public.food_servings (food_id, label, grams, sort_order)
select id, 'Half (100 g)', 100, 0 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = 'Half (100 g)');
insert into public.food_servings (food_id, label, grams, sort_order)
select id, '100 g', 100, 1 from public.foods where catalogue_version_id = (select id from public.food_catalogue_versions where version = 'usda-sr-legacy-2018-04-v1') and external_id = 'usda-171705'
and not exists (select 1 from public.food_servings fs where fs.food_id = foods.id and fs.label = '100 g');
