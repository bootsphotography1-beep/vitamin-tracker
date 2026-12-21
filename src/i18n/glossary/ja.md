# Japanese glossary for Mike

The translation of Mike's interface into Japanese follows these rules and
terms. Use them for every new string so the app reads as one voice.

## Voice and style

- Polite です/ます in sentences; buttons and labels are short nouns or verb stems (保存, キャンセル, 完了, 食事を記録).
- No spaces between Japanese and Latin words or numbers (Mikeの記録, 3件). Full-width punctuation 、。「」; no exclamation marks unless the English is celebratory.
- Keep *Mike*, *Sprig*, *Apple Health*, *Apple Watch* in Latin script. Keep unit symbols (g, mg, kcal).
- Japanese has one plural form: write `{n, plural, other {…}}` with the same placeholder.
- Mike is a friendly, plain-spoken nutrition coach: short sentences, no jargon, never preachy. Match the English tone; don't add emoji or exclamation marks it doesn't have.
- Placeholders in braces (`{count}`, `{name}`) and rich-text tags (`<b>…</b>`) stay exactly as they are: same names, same tags. Move them wherever the sentence needs them.
- In `{n, plural, …}` and `{x, select, …}` messages, translate only the text inside the branches; keep `#`, the keywords and the argument names. Give every plural form the language uses.
- Keys with a context (`muscle␄Back`) are the same English word with a different meaning: translate the meaning the context names.

## Terms

| English | Japanese |
|---|---|
| Mike / Mike Pro / Sprig / Apple Health / Apple Watch / iPhone / USDA / Gemini / Whoop | = (brand and product names never change) |
| log (verb: record food, weight, a workout) | 記録する |
| meal | 食事 |
| Breakfast / Lunch / Dinner / Snacks (default meal names) | 朝食 / 昼食 / 夕食 / 間食 |
| food (an item logged) | 食品 |
| serving / portion | 1食分 / 量 |
| calories (energy) | カロリー |
| protein / carbs (carbohydrates) / fat / fiber | タンパク質 / 炭水化物 / 脂質 / 食物繊維 |
| macros | マクロ栄養素 |
| nutrient / vitamins and minerals / micronutrients | 栄養素 / ビタミンとミネラル / 微量栄養素 |
| Daily Value (DV, % of the daily reference) | 1日の目安量 |
| target / daily targets | 目標 / 1日の目標 |
| Today (tab) / Trends (tab) / Train (tab) / Profile | 今日 / 推移 / トレーニング / プロフィール |
| diary (the day's food log) | 記録 |
| streak | 連続記録 |
| buddy (the mascot companion) | 相棒 |
| workout / set / rep / rest / exercise | ワークアウト / セット / レップ / 休憩 / 種目 |
| Ask Mike (chat feature) | Mikeに聞く |
| Quick Log (feature) | クイック記録 |
| Premium / founding member | プレミアム / 創設メンバー |
| Save / Cancel / Done / Delete / Undo / Next / Back / Close / Edit / Add | 保存 / キャンセル / 完了 / 削除 / 取り消す / 次へ / 戻る / 閉じる / 編集 / 追加 |
| Talk (voice logging button; quoted in the iOS microphone prompt) | 話す |
| Save meals to Apple Health (setting; quoted in the iOS Health prompt) | 食事をApple Healthに保存 |
| barcode / nutrition label | バーコード / 栄養成分表示 |
