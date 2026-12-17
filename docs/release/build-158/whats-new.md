# What's new in Mike, build 158

User-facing list for the App Store "What's new" and the in-app notes. Sentence case, short. Everything here is new since build 157.

Faster food search and a smarter barcode scanner, a refreshed lifting screen with a new rest timer and swipe-to-delete sets, and a customizable Today screen with widgets.

---
Notes for the person publishing (not part of the list):

Build 158 ships everything since build 157: barcode not found and custom food, torch and Type barcode, faster search, custom food delete with Undo, minimal Profile (7b222028); animations and lifting pass 1 (dd841659); customizable Today widget grid, pass 2 (ea5e3af9); and the Today polish commits (80679e89, 73f4c3f2, 79f0f00a).
Build 158 has no database, edge function or flag changes. Coach and Quick Log stay off (`COACH_ENABLED` and `QUICK_LOG_ENABLED` are false in `src/lib/mikeFeatures.ts`).
