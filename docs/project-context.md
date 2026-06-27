# DSA Tracker Project Context

## What this project is

DSA Tracker is a local-first web application for tracking solved data structures and algorithms questions across many overlapping preparation lists. It is designed for people practicing from lists such as NeetCode 150, NeetCode 250, Striver 79, Striver A2Z, Love Babbar DSA Sheet, and personal custom lists.

The central product idea is simple: a question should have one shared progress record even when it appears in many lists. If the user marks "Two Sum" done in NeetCode 150, it should also appear done in Striver A2Z, All Questions, Favorites, and every future imported list that resolves to the same question.

## Main use cases

- Track solved questions across multiple curated lists.
- Import lists from XLSX, CSV, TSV, JSON, and Markdown files.
- Create custom practice lists directly in the app.
- Add one-off questions manually while preserving the global synced progress model.
- Store multiple platform links per question, including LeetCode, GeeksForGeeks, InterviewBit, CodeChef, Codeforces, HackerRank, HackerEarth, and NeetCode.
- Browse company-wise question lists from imported company metadata.
- Normalize imported topic and company names so filters stay consistent.
- Enable or disable which platforms are shown in the question table.
- Mark favorites and browse them as a generated list.
- Track completion status, solve count, confidence, notes, and recent activity.
- Persist settings and tracker data in the browser with no backend required.

## Current feature set

- Dashboard with global solved count, total solve count, high-confidence count, list count, pie charts, company-wise list access, and recently solved questions.
- Sidebar with all lists and per-list progress.
- Synced done state across every list by using a shared per-question progress record.
- Separate `done` and `doneCount` fields.
- Confidence options:
  - Low
  - Medium
  - Confident
  - Can write with my eyes closed
- Favorites tracked per question and exposed through the Favorites list.
- Import support:
  - `.xlsx`
  - `.csv`
  - `.tsv`
  - `.json`
  - `.md`
  - `.markdown`
- Supported import column names include variants such as `title`, `problem`, `problems`, `problem name`, `question`, `questions`, `question name`, `name`, `difficulty`, `level`, `tags`, `topic`, `category`, `aliases`, links, and platform-specific columns.
- Markdown import supports table-like rows and simple Markdown links.
- XLSX import scans every sheet, detects likely header rows, maps common column synonyms, uses sheet names as topic hints, and reads hyperlink relationships from question-title cells.
- Settings page for theme, platform visibility, list behavior, table columns, compact density, export, and reset.
- Settings toggles for difficulty, topic, and notes columns.
- Multiple themes with matching typography: Claude beige, black, hacker terminal, minimal, and system.
- Local JSON export for backups.

## Technical architecture

The project is a Vite React TypeScript app.

Important files:

- `src/App.tsx`: Main app shell, dashboard, list table, import flow, custom list creation, settings, and state mutation handlers.
- `src/types.ts`: Domain model types.
- `src/data.ts`: Supported platforms, confidence levels, default settings, seed questions, seed lists, and initial state creation.
- `src/importers.ts`: XLSX, CSV, TSV, JSON, and Markdown parsing plus question identity helpers.
- `src/storage.ts`: Local storage load, save, and reset helpers.
- `src/App.css`: Application layout and component styling.
- `src/index.css`: Global theme tokens and base browser styling.

## Data model

The state is normalized:

```ts
type TrackerState = {
  questions: Record<string, Question>
  lists: Record<string, QuestionList>
  progress: Record<string, Progress>
  activity: Activity[]
  settings: Settings
  activeListId: string
}
```

This split is the key design decision.

`Question` stores canonical question data:

- `id`
- `title`
- `difficulty`
- `tags`
- `companies`
- `links`
- `aliases`
- timestamps

`QuestionList` stores list membership only:

- `id`
- `name`
- `description`
- `questionIds`
- color
- timestamps

`Progress` stores user progress per unique question:

- `done`
- `doneCount`
- `confidence`
- `favorite`
- `lastDoneAt`
- `notes`

Because every list points to the same `questionId`, progress synchronization is automatic. There is no need to update every list when a question is solved; every list reads the same `progress[questionId]`.

## Duplicate and sync strategy

Imported questions are merged into existing questions when any of these match:

- normalized title
- normalized alias
- exact platform link overlap

New imported questions use a canonical ID from:

1. LeetCode slug when available.
2. Otherwise, a slugified title.

This keeps common overlaps like "Two Sum" stable while allowing platform links to fill in over time.

## Import behavior

The import flow creates or reuses a list by slugified list name. Every imported question is merged into the global question dictionary and then attached to the imported list and the All Questions list.

XLSX parsing uses a custom lightweight parser built on `fflate`. The parser reads workbook XML, all worksheet tabs, shared strings, and hyperlink relationship files. This lets the app detect questions when the link is embedded inside the question title cell instead of being placed in a separate URL column.

The import engine is heuristic rather than template-bound:

- It scans all sheets in an `.xlsx` workbook.
- It scores likely header rows instead of assuming the first row is the header.
- It recognizes common column variants such as `Question`, `Questions`, `Problem`, `Problems`, `Problem Name`, `Question Name`, `Link`, `Question Link`, `Problem Link`, `Topic`, `Tags`, `Category`, `Difficulty`, and `Level`.
- It recognizes company metadata from columns such as `Company`, `Companies`, `Asked In`, and `Asked By`.
- It ignores columns like `Notes`, `Takeaways`, `Approach`, `TC`, `SC`, `Revision`, `Status`, and `Solution` when inferring the question title.
- It scans every cell for URLs and maps known domains to supported platforms.
- It preserves hyperlinks attached to cells, especially question-title cells.
- It uses non-generic sheet names as topic tags when a workbook splits topics into separate tabs.
- It falls back to choosing the most plausible non-URL text cell as the title when headers are missing or unusual.

Legacy binary `.xls` files are intentionally not supported in this version. Modern `.xlsx` is supported.

## Persistence

The app currently persists to `localStorage` under:

```txt
dsa-tracker-state-v1
```

This is intentionally simple for the first version:

- no backend setup,
- no account requirement,
- very fast reads and writes,
- private to the browser profile.

Future backend storage can keep the same domain model and replace `src/storage.ts` with an API or IndexedDB layer.

## Google Sheets sync design

The app can be connected to Google Sheets, but a shared editor link by itself is not enough for safe automatic browser writes. The browser needs an authorized identity or a trusted backend because Google Sheets API writes require authenticated requests. Relevant official references:

- Google Sheets API JavaScript quickstart: https://developers.google.com/sheets/api/quickstart/js
- Google Identity Services for browser OAuth: https://developers.google.com/identity/oauth2/web/guides/overview
- Sheets values batch update endpoint: https://developers.google.com/sheets/api/reference/rest/v4/spreadsheets.values/batchUpdate

Recommended implementation path:

1. Keep browser cache as the instant local source of truth.
2. Add a Google connection screen where the user signs in with Google OAuth and pastes or selects the spreadsheet once.
3. Store only sync metadata locally: spreadsheet ID, selected sheet names, last sync timestamp, and last remote revision marker. Do not store long-lived secrets in local storage.
4. Write tracker state to a predictable sheet schema:
   - `questions`
   - `lists`
   - `list_questions`
   - `progress`
   - `activity`
   - `settings`
5. On app load, read the sheet, merge with local cache, then render immediately from the merged state.
6. On UI updates, update local cache first, queue a sync operation, debounce writes, then batch update the sheet.
7. Show sync states in the UI: cached, syncing, synced, conflict, offline, and authorization expired.

Important future problems to handle before shipping sync:

- Shared editor links do not prove that the current browser session has API permission.
- Browser-only OAuth access tokens expire; the app must handle reconnect without losing local edits.
- Two devices can edit the same sheet at the same time. Use `updatedAt` per record and preserve both sides when conflicts are ambiguous.
- Sheets has quota and latency limits. Batch writes and debounce rapid table edits.
- Sheets is not a relational database. Keep the schema flat, append-friendly, and easy for users to inspect.
- If the user renames tabs or edits headers manually, the app should detect schema drift and offer to repair it.
- Offline edits should remain cached locally and sync later.

If seamless multi-device sync becomes a core feature, the more robust architecture is a tiny backend or serverless worker that owns Google service credentials and exposes app-specific sync endpoints. That would avoid placing sensitive credentials in the browser and would make conflict handling more reliable.

Current implementation:

- Settings includes a Google Sheets database panel.
- The user can paste a spreadsheet link once; the spreadsheet ID is extracted and stored locally.
- When `VITE_GOOGLE_CLIENT_ID` is configured, the app uses Google Identity Services OAuth in the browser.
- Sync creates/uses these tabs: `questions`, `lists`, `list_questions`, `progress`, `settings`, and `activity`.
- Sync clears those tabs before writing the latest normalized data so deleted rows do not remain stale.
- Auto-sync is debounced after local changes when enabled; manual Connect / sync is also available.
- Access tokens are requested from Google and are not stored in local storage.
- `VITE_GOOGLE_CLIENT_ID` is configured once for this app/environment. It is not created per spreadsheet and not created per user; each user signs in and grants access to the spreadsheet they provide.

## UI principles

- Dashboard first, not a marketing page.
- Dense but readable controls suitable for repeated daily use.
- Stable table columns to avoid layout shifts.
- Compact action controls for done state, solve count, confidence, links, and favorites.
- Sidebar progress makes each list visible without leaving the main workflow.
- Settings persist and affect the interface immediately.
- Theme tokens keep Claude beige, black, hacker, minimal, and system modes consistent.
- Settings can be explicitly saved and confirmed with a toast, while still persisting immediately.
- Confidence changes tint the entire question row so weak, medium, confident, and mastered questions are visually scannable.

## Known limitations

- The app is local-first only; data does not sync between devices yet.
- Import parsing is forgiving but not exhaustive. Very irregular sheets may need column cleanup.
- Duplicate detection is good for common lists but not a full cross-platform problem-matching database.
- Platform link editing after import is not yet exposed in the UI.
- Notes are editable in the table and can be shown or hidden without changing stored data.

## Suggested next steps

- Add per-question detail drawer with editable links, aliases, notes, and tags.
- Add IndexedDB for larger imports and future offline resilience.
- Add sample import templates.
- Add list-level topic grouping.
- Add spaced repetition review mode using confidence and last solved date.
- Add cloud sync or file-based import/export workflows when multi-device use becomes important.
