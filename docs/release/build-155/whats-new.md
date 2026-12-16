# What's new in Mike, build 155

User-facing list for the App Store "What's new" and the in-app notes. Sentence case, short, no flags or unreleased features. Everything here is new since build 154.

- Train is a new tab, in place of Mike.
- Start a workout from a free program or from your own plan.
- Log each set as you go. The rest timer counts to a set end time, so it stays right when you switch apps.
- Minimise a workout to a bubble. Discard it with the X on the bubble; Undo brings it back.
- See your personal records, weekly stats and past lifts. Copy or delete a past lift, with Undo.
- Exercise pages show the steps and a short animation. Acknowledgements in Train settings credits the Open Exercises Dataset (CC BY 4.0).
- Edit a workout in progress, add an exercise mid-workout, and make custom exercises with muscle and equipment menus.
- Pick pounds or kilograms for lifts.
- Menus and popups animate in and out, and keep their colours in light and dark mode.
- The launch screen shows Sprig, animated.

---
Notes for the person publishing (not part of the list):

Build 155 has no database, edge function or flag changes. Coach and Quick Log stay off (`COACH_ENABLED` and `QUICK_LOG_ENABLED` are false in `src/lib/mikeFeatures.ts`), so do not mention them. The Mike tab is replaced by Train: the Ask Mike chat is no longer reachable from the tab bar (see `remote-steps.md`, known issues) and the App Store text should not promise it.
