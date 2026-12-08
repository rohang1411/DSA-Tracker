# DSA Tracker: project context

Read this first. It is the map of the project: what it does, where things live, how data flows, and the decisions behind them. `AGENTS.md` has the short working rules for coding agents.

## What this project is

A local-first web app for tracking DSA practice. The main flow is company-first: open a company (for example Amazon), see every list you have for it (different GitHub repos, time windows, versions), open one list as a sheet, and track per question: done, solve count, confidence, "redo", notes, favorite.

Progress belongs to the **question**, not to a list. Mark "Two Sum" done in one Amazon list and it is done in every other list, company, and custom list that contains it.

## Site map

The app is a single page with hash routes (`#/...`), so it works on localhost and on GitHub Pages with no server rewrites. Routing lives in `src/App.tsx` (`useRoute`, `parseRoute`).

| Route | Screen | Component | What it shows |
| --- | --- | --- | --- |
| `#/` | Dashboard | `Dashboard` in `src/App.tsx` + `ListSheet` | Totals, charts, recent solves, top companies, then the All Questions sheet. Shows the import panel when empty. |
| `#/companies` | Companies index | `CompaniesView` in `src/components/CompanyViews.tsx` | Import panel (GitHub URL or file), company cards, search and sort. |
| `#/company/<slug>` | Company page | `CompanyView` | The company's lists as cards. Sort by recently updated (default), recently imported, most questions, most left to do, most complete, name. Filter by time window and source repo. Includes a virtual "All <company> questions" card. |
| `#/list/<id>` | List sheet | `ListSheet` in `src/components/ListSheet.tsx` | The tracking table: filters (status, difficulty, topic, confidence, top N), sort (source order, frequency, acceptance, name, ...), source strip with upstream date and "Refresh from source", details drawer with preserved source columns. Also used for custom lists, Favorites, and `company-all:<slug>`. |
| `#/settings` | Settings | `SettingsView` in `src/App.tsx` | Theme, table columns, platforms, GitHub sync, progress file export/import, Google Sheets backup, full backup, reset. |

Navigation chrome: sidebar (Dashboard, Companies, your top companies, custom lists, create list, Settings) and breadcrumbs on company and list pages.

## Source map

```
src/
  main.tsx              React entry
  App.tsx               App shell, routing, all state mutations, sync orchestration, Dashboard, Settings, toast
  types.ts              Domain types (Question, QuestionList, ListEntry, Progress, Settings, TrackerState, ...)
  data.ts               Platforms, confidence levels, default settings, empty initial state
  importers.ts          Pure list parsing: CSV/TSV/Markdown/JSON/XLSX -> ImportedQuestion[]
  github.ts             GitHub URL parsing, repo scan, raw file download, upstream date, path -> company/period
  tracker.ts            Pure state transforms: importList, addQuestion, company summaries
  sync.ts               SyncBundle build/merge/union, file export/import, private-repo sync over the GitHub contents API
  sheetsSync.ts         Legacy write-only Google Sheets export
  storage.ts            Split localStorage persistence, migration, GitHub token storage
  normalizers.ts        Topic and company name normalisation
  ui.ts                 Shared UI helpers (dates, platform icons, ranks)
  components/
    ImportPanel.tsx     GitHub URL scan/pick/import + file upload
    CompanyViews.tsx    CompaniesView and CompanyView
    ListSheet.tsx       Sheet table, filters, details drawer, memoised rows
  App.css, company.css, index.css   Styles; theme tokens are in index.css
  __tests__/            Vitest tests (parsers, import/merge, GitHub paths, sync)
docs/project-context.md This file
.github/workflows/deploy.yml   Build, test and publish to GitHub Pages
```

## Data model

```ts
TrackerState = {
  questions: Record<id, Question>      // canonical facts: title, difficulty, tags, companies, links, aliases
  lists: Record<id, QuestionList>      // membership + per-list data
  progress: Record<id, Progress>       // THE user's data, one record per question
  activity: Activity[]                 // last 40 events, device-local
  settings: Settings
  deletedLists: Record<id, isoTime>    // tombstones so sync does not resurrect deleted lists
}
```

- `QuestionList` keeps `questionIds` plus optional company-list fields: `company`, `period`, `source` (`github` repo/ref/path/url, or `file`), `sourceUpdatedAt` (upstream commit date), `importedAt`, `entries` and `columns`.
- `ListEntry` (`list.entries[questionId]`) holds what is specific to a question **in that list**: `rank` (row order in the source), `frequency`, `acceptance`, and `extra` (every other source column, keyed by its original header). Frequency scales differ between sources (0-100 in one, ~0-6 in another), so compare it only within a list.
- `Progress` has `done`, `doneCount`, `confidence`, `favorite`, `redo`, `notes`, `lastDoneAt`, and `updatedAt` (set on every edit; used to merge across devices).
- `dashboard` ("All Questions") and `favorites` are built-in views; their `questionIds` are derived at render time, not stored.
- Company membership: a company appears if any list has `company`, or any question has it in `companies`. Importing a list for a company also tags its questions with that company.

## Importing

Entry points: `ImportPanel` (UI) -> `github.ts` (`parseGithubUrl`, `scanRepo`, `fetchList`) -> `importers.ts` (`parseListText`, `parseXlsx`) -> `tracker.ts` (`importList`).

**GitHub URL.** Accepts a repo (`github.com/o/r`), a folder (`/tree/<ref>/<path>`), a file (`/blob/...`), a `raw.githubusercontent.com` link, or `owner/repo`. The browser calls `api.github.com` (one tree request) and `raw.githubusercontent.com`; both allow CORS, so this works from localhost and Pages with no backend. Anonymous API limit is 60 requests/hour per IP; the sync token, if set, is reused to raise it. Large repos (hundreds of company folders) are not auto-imported: the panel lists candidate files with a filter box and you tick what you want.

**Company and period detection** (`describePath` in `github.ts`): `Amazon/5. All.csv` -> Amazon, "All time"; `amazon_alltime.csv` -> Amazon, "All time"; `data/amazon.csv` -> Amazon; `README.md` in a repo whose name contains a known company -> that company. The "Company" box overrides detection.

**Upstream date**: the last commit touching the file (`commits?path=`), falling back to the repo's `pushed_at`. This is what "most recently updated" sorts by.

**Formats** (`importers.ts`): CSV/TSV (delimiter sniffed, BOM stripped, quoted fields), Markdown tables (header-driven, alignment rows, `[title](url)` cells), Markdown bullet/numbered lists with links (headings become topics, trailing "Easy/Medium/Hard" or emoji set difficulty), JSON (array, wrapper object, or keyed sections), XLSX (all sheets, cell hyperlinks, `HYPERLINK()` formulas; with several tabs the tab name becomes a topic), plain text lists of URLs. Header synonyms are mapped (`Problem`, `Question`, `Leetcode Question Link`, `Freq`, `Acceptance Rate`, `ID`, ...). Unknown columns are preserved in `extra`. LeetCode URLs are normalised to `https://leetcode.com/problems/<slug>/` so the same problem always matches. Notes/solution/status columns from the source are kept as extras, never used as titles.

**Matching and merging** (`importList`): a row matches an existing question by LeetCode slug/any platform link, then by title or alias, else it becomes a new question. Matching uses lookup maps built once per import, so cost is linear in rows. Re-importing a list id replaces that list's membership and entries but never touches progress. The list id for GitHub imports is derived from repo + path, so re-import and refresh update in place.

## Persistence

`localStorage`, split so the common write is small (`storage.ts`):

- `dsa-tracker:v2:catalog`: questions, lists, deletion markers (large, rarely written)
- `dsa-tracker:v2:progress`: progress (small, written on each edit)
- `dsa-tracker:v2:meta`: settings, activity, active list
- `dsa-tracker:github-token`: sync token, kept out of state, exports and sync files

Writes are debounced (350 ms), only changed slices are written, and everything flushes when the tab is hidden. `loadState` migrates the old single-key `dsa-tracker-state-v1`. If storage is full the user gets a toast instead of a silent failure. All state changes go through `update()` in `App.tsx`, which keeps a ref in step with React state so background work always reads the latest.

## Syncing localhost and GitHub Pages

`localhost` and `https://<user>.github.io` are different origins, so they have separate `localStorage`. Three mechanisms, all built on one format, the **sync bundle** (`sync.ts`):

- **Bundle**: all non-default progress, list definitions, deletion markers, and the questions that no GitHub list will recreate. Lists imported from GitHub travel as references (repo + ref + path) and are re-downloaded on the other device; custom lists and file imports travel in full. This keeps the file small (a few KB to a few hundred KB).
- **Merge rule**: per question, the edit with the newest `updatedAt` wins; lists union, with deletion markers honoured. Pushing unions with the remote copy first, so a device that has not downloaded a list yet never erases it.
- **Private GitHub repo (chosen option)**: Settings -> "Sync between devices". The user supplies a private repo (`owner/name`), a fine-grained token with Contents read/write on that repo only, and a file path. The app pulls on load and when the tab regains focus, then pushes 4 s after edits, via the GitHub contents API (conflict-safe through the file `sha`, retried 3 times). Tradeoffs: no new account or service and history for free, but a token lives in each browser's `localStorage` (any script on that origin can read it, so only grant the minimum scope and use a dedicated repo), and sync is eventually consistent, not live. Use a **private** repo; the UI warns if it is public.
- **Progress file**: Export progress / Import and merge. No token, fully manual, same merge rule.
- **Full backup**: raw state JSON including list contents. Import accepts it too.
- **Google Sheets** (older feature, `sheetsSync.ts`): write-only dump of tables for viewing in a spreadsheet. It does not read back, so it is not a sync path.

## Deploying to GitHub Pages

`vite.config.ts` uses `base: './'` and routing is hash-based, so the build works from any path. `.github/workflows/deploy.yml` lints, tests, builds, and publishes `dist/` on every push to `main`. One-time setup: repo Settings -> Pages -> Source: GitHub Actions. The site is then at `https://<user>.github.io/<repo>/`; link to it from the portfolio. Local use: `npm run dev` or `npm run build && npm run preview`.

## Conventions

- Parsing and state transforms are pure and unit-tested; keep new logic in `importers.ts`, `tracker.ts`, `sync.ts`, `github.ts` and add tests in `src/__tests__/`.
- Progress is global per question; never store progress on a list.
- Every progress edit must set `updatedAt` (use `touchProgress`) or sync cannot order it.
- Table rows are memoised; handlers passed to `ListSheet` must keep stable identities (see `handlers` in `App.tsx`).
- Themes are CSS variables in `index.css`; new UI should use the tokens, not hard-coded colours.

## Known limitations

- Anonymous GitHub API limit (60/hour per IP) can block scanning many repos; a token in Settings raises it to 5,000/hour.
- Private source repos are not supported for import (raw downloads are unauthenticated).
- Sync is last-writer-wins per question; two devices editing the same question's notes at once keep only the newest.
- `localStorage` is about 5 MB. Importing many large company lists (each Amazon "All" list is ~2,000 rows) can approach it; consider IndexedDB if that happens.
- Frequency numbers are not comparable across different sources.
- Legacy `.xls` is not supported; use `.xlsx`.

## Ideas for next steps

- IndexedDB catalog storage; list-level "new since last import" badges after a refresh.
- Spaced-repetition review queue driven by `redo`, confidence, and `lastDoneAt`.
- Optional per-question editing of links, aliases and topics.
