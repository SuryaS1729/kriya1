fix startup screen animation
fix the "add todays todo" in main screen
widgets for ios and android
voice dictations for all languages (can be done in backend)
gyro effect in onboarding

## Start the Gita from any shloka (planned, discussed 2026-11-28)
Let any user (new or existing) jump their progress to a chosen verse, e.g. 2.11 → 11.2, and continue from there.

How: progress is `(completed tasks + offset) % total` (`currentShlokaIndex` in lib/progress.ts, offset in table `kriya_shloka_offset`). Jumping = rewrite the offset so the index lands on the target. Completions continue from the target; unchecking still steps back one; wraps after 18.78. Bookmarks/tasks untouched. Use `getChapterCounts()` / `getChapterBaseIndex()` (lib/shloka.ts) for chapter/verse → index. Read screen isn't progress-gated, so jumping forward unlocks nothing that matters. Jumping back to 1.1 = "restart the Gita".

To decide / build:
- History progress card ("445 / 701", "63% Complete") would imply verses were read. Recommended: relabel as position ("Verse 445 of 701"); alternative is a separate real "verses read" count.
- Picker: bottom sheet, chapter (1–18, with names) → verse grid for that chapter, current verse preselected. Entry point at top of history.tsx.
- Confirm before applying ("Continue from Chapter 11, Verse 2? Your tasks stay as they are.").
- Optional: "Continue from this verse" button on the shloka detail page (app/shloka/[id].tsx).
- Later: offer a starting point during onboarding.
