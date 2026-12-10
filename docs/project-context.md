# DSA Tracker: project context

Read this first. It is the map of the project: what it does, where things live, how data flows, and the decisions behind them. `AGENTS.md` has the short working rules for coding agents.

## What this project is

A local-first web app for tracking DSA practice. The main flow is company-first: open a company (for example Amazon), see every list you have for it (one per source: a GitHub repo, a workbook, an upload), open one list as a sheet and filter it by time window (30 days, 3 months, all time...), and track per question: done, solve count, confidence, "redo", notes, favorite.

Progress belongs to the **question**, not to a list. Mark "Two Sum" done in one Amazon list and it is done in every other list, company, and custom list that contains it.

## Site map

The app is a single page with hash routes (`#/...`), so it works on localhost and on GitHub Pages with no server rewrites. Routing lives in `src/App.tsx` (`useRoute`, `parseRoute`).

| Route | Screen | Component | What it shows |
| --- | --- | --- | --- |
| `#/` | Dashboard | `Dashboard` in `src/App.tsx` + `ListSheet` | Totals, charts, recent solves, top companies, then the All Questions sheet. Shows the import panel when empty. |
| `#/companies` | Companies index | `CompaniesView` in `src/components/CompanyViews.tsx` | Import panel (GitHub URL or file), company cards, search and sort. |
| `#/company/<slug>` | Company page | `CompanyView` | The company's lists as cards. Sort by recently updated (default), recently imported, most questions, most left to do, most complete, name. Filter by time window and source repo. Includes a virtual "All <company> questions" card. |
| `#/list/<id>` | List sheet | `ListSheet` in `src/components/ListSheet.tsx` | The tracking table: filters (status, difficulty, topic, confidence, top N), sort (source order, frequency, acceptance, name, ...), source strip with upstream date and "Refresh from source", details drawer with preserved source columns. Also used for custom lists, Favorites, and `company-all:<slug>`. |
| `#/settings` | Settings | `SettingsView` in `src/components/SettingsView.tsx` | Theme studio (Claude, Claude Dark, Midnight, Terminal, Minimal, System), saving and backup (browser, backup file, GitHub sync, manual copies), table columns, platforms, Google Sheets copy, reset. |

Navigation chrome: sidebar (Dashboard, Companies, your top companies, custom lists, create list, Settings) and breadcrumbs on company and list pages.

## Source map

```
src/
  main.tsx              React entry
  App.tsx               App shell, routing, all state mutations, sync orchestration, Dashboard, Settings, toast
  types.ts              Domain types (Question, QuestionList, ListEntry, Progress, Settings, TrackerState, ...)
  data.ts               Platforms, confidence levels, default settings, empty initial state
  importers.ts          Pure list parsing: CSV/TSV/Markdown/JSON/XLSX -> ImportedQuestion[]
  github.ts             GitHub URL parsing, repo scan (one tree request, ETag-conditional), raw file download, upstream date
  structure.ts          Pure structure detection: period vocabulary, layout shapes A-F, repeated-filter inference
  patternCache.ts       Learned companies/filters, cached repo listings (ETag) and file dates, all in localStorage
  backup.ts             File System Access auto-backup: file handle in IndexedDB, permission, read/write
  tracker.ts            Pure state transforms: importList, addQuestion, company summaries
  sync.ts               SyncBundle build/merge/union, file export/import, private-repo sync (cached remote version, conditional reads, direct pushes)
  sheetsSync.ts         Write-only Google Sheets export and its sign-in (token cached for its hour; only a click may open Google's window)
  storage.ts            Split localStorage persistence, migration, GitHub token storage
  normalizers.ts        Topic and company name normalisation
  ui.ts                 Shared UI helpers (dates, platform icons, ranks)
  components/
    ImportPanel.tsx     GitHub URL scan/pick/import + file upload; shows the detected layout and time-window chips
    CompanyViews.tsx    CompaniesView and CompanyView
    ListSheet.tsx       Sheet table, filters, details drawer, memoised rows
    Select.tsx          Custom dropdown (portal listbox, keyboard, type-ahead); replaces every native <select>
    Dashboard.tsx, SettingsView.tsx   Dashboard and Settings screens
  index.css             Design tokens and the five themes (all colour, radius, type, density, motion variables)
  App.css               Layout and components, written only against the tokens
  themes.css            Per-theme structural rules (shapes, interactions, progress bars, caret...) 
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

- `QuestionList` keeps `questionIds` plus optional company-list fields: `company`, `windows`, `legacyIds`, `source` (`github` repo/ref/path/url, or `file`), `sourceUpdatedAt` (upstream commit date), `importedAt`, `entries` and `columns`.
- `ListEntry` (`list.entries[questionId]`) holds what is specific to a question **in that list**: `rank` (row order in the source), `frequency`, `acceptance`, and `extra` (every other source column, keyed by its original header).
- **One list per source, windows as filters.** A company's `30 days`, `3 months`, `all time` files from one repo (or one workbook, or uploads named `amazon_30days.csv`...) are ONE list. `list.windows` is the set of filters (`{key,label,rank}`, narrowest first); `entry.byWindow[key]` holds the question's rank/frequency/acceptance in each window it appears in (so a question in three windows is one question tagged with three windows); top-level `rank/frequency/acceptance` are those of the broadest window, and `rank` is the position in the whole list. `source.parts` lists every file (`path` or `fileName`, plus its `window` key) so Refresh re-downloads them all and sync sends them as a reference. Lists without windows (a plain `Amazon.csv`) have no `windows` and no `byWindow`.
- **Ids**: GitHub company lists are `slugify(repo-company)` (`githubGroupId`), uploads `file-<company or stem>` (`fileGroupId`), non-company GitHub files `githubListId(repo, path)`. Importing a window merges into the existing list and replaces only that window; Refresh replaces the whole list from its parts.
- **Migration**: `unifyLegacyLists` (run in `loadState` and on every remote bundle in `mergeBundle`) folds older per-file lists (`list.period`, one file each) into the unified list, carrying membership and per-window frequency, tombstoning the old ids and recording them in `legacyIds` (old `#/list/<id>` links still open). Progress lives on questions, so nothing is lost. It is idempotent. Frequency scales differ between sources (0-100 in one, ~0-6 in another), so compare it only within a list.
- `Progress` has `done`, `doneCount`, `confidence`, `favorite`, `redo`, `notes`, `lastDoneAt`, and `updatedAt` (set on every edit; used to merge across devices).
- `dashboard` ("All Questions") and `favorites` are built-in views; their `questionIds` are derived at render time, not stored.
- Company membership: a company appears if any list has `company`, or any question has it in `companies`. Importing a list for a company also tags its questions with that company.

## Importing

Entry points: `ImportPanel` (UI) -> `github.ts` (`parseGithubUrl`, `scanRepo`, `fetchList`) -> `importers.ts` (`parseListText`, `parseXlsx`) -> `tracker.ts` (`importList`).

**GitHub URL.** Accepts a repo (`github.com/o/r`), a folder (`/tree/<ref>/<path>`), a file (`/blob/...`), a `raw.githubusercontent.com` link, or `owner/repo`. The browser calls `api.github.com` (one tree request) and `raw.githubusercontent.com`; both allow CORS, so this works from localhost and Pages with no backend. Anonymous API limit is 60 requests/hour per IP; the sync token, if set, is reused to raise it. Large repos (hundreds of company folders) are not auto-imported: the panel lists candidate files with a filter box and you tick what you want.

**Structure detection** (`structure.ts`, pure). The scan reads the whole repo tree once and classifies every list file by *shape*, then reports the dominant layout:

| Shape | Example | Company | Filter |
| --- | --- | --- | --- |
| A | `Amazon/thirty days/questions.csv` | folder | sub-folder |
| B | `Amazon/3months.csv`, `Amazon/1. Thirty Days.csv` | folder | file name |
| C | `30-days/amazon.csv` | file name | folder |
| D | `amazon_alltime.csv`, `Goldman Sachs 6 months.csv`, `google3months.csv` | file name prefix | file name suffix |
| E | `Amazon/Amazon.csv`, `Amazon/Easy.csv` | folder | file name (if it is not just the company) |
| F | `data/amazon.csv` | file name | none |

Each file is judged on its own, so mixed repos work; the repo-wide pass only decides which *uncertain* guesses to trust (an unknown flat name such as `zoho_all.csv` is a company when several names share several windows, or most names are known companies; `NeetCode 150.csv` is not a company). Wrapper folders (`data/`, `companies/`, `A-C/`) are skipped.

Files of the same company from the same repo are fetched, then grouped by `groupFetched` into one list (`importGroup` in `tracker.ts`); uploads go through `groupUploads`. Windows can also come from inside a file (`applyWindowHints` in `importers.ts`): one sheet tab or heading or JSON key per window, or a `Period`/`Timeframe` column (several windows in one cell are fine). Google Sheets cannot be fetched from the browser (no CORS on exports), so download a Sheet as `.xlsx` and upload it.

Time windows are parsed semantically (`parsePeriod`): `thirty days`, `thirtydays`, `30-days`, `last_30_days`, `1 month`, `3months`, `threemonths`, `90 days`, `6mo`, `6+ months`, `more than six months`, `oneyear`, `12 months`, `alltime`, `overall`, with ordering prefixes (`1.`, `01_`). They normalise to one key (`30d`, `3m`, `6m`, `gt-6m`, `1y`, `all`) and label, with a sort rank. Names the vocabulary does not know but that recur under three or more company folders (`easy`, `recent`) are treated as filters too.

**What is remembered** (`patternCache.ts`, all optional cache, safe to delete): company names and filter names learned from repos with a clear structure (so `bazco.csv` is a company in the next repo), the layout per repo, the compact file listing of the last four repos with its ETag, and upstream dates keyed by repo+path+content hash.

**API budget.** First scan: 2 requests (repo metadata + one recursive `git/trees` call; a folder URL reads only that sub-tree via `ref:path`). Re-scan of an unchanged repo: 1 conditional request answered 304 (free). File contents come from `raw.githubusercontent.com` (not API-limited). A file's upstream date costs one `commits` request only the first time that content is seen (more than five files per import use the repo's push date instead); refreshing an unchanged list costs no API requests because the date is found by the file's git blob hash (`gitBlobSha`).

**Upstream date**: the last commit touching the file, falling back to the repo's `pushed_at`. This is what "most recently updated" sorts by.

**Formats** (`importers.ts`): CSV/TSV (delimiter sniffed, BOM stripped, quoted fields), Markdown tables (header-driven, alignment rows, `[title](url)` cells), Markdown bullet/numbered lists with links (headings become topics, trailing "Easy/Medium/Hard" or emoji set difficulty), JSON (array, wrapper object, or keyed sections), XLSX (all sheets, cell hyperlinks, `HYPERLINK()` formulas; with several tabs the tab name becomes a topic), plain text lists of URLs. Header synonyms are mapped (`Problem`, `Question`, `Leetcode Question Link`, `Freq`, `Acceptance Rate`, `ID`, ...). Unknown columns are preserved in `extra`. LeetCode URLs are normalised to `https://leetcode.com/problems/<slug>/` so the same problem always matches. Notes/solution/status columns from the source are kept as extras, never used as titles.

**Matching and merging** (`importList`): a row matches an existing question by LeetCode slug/any platform link, then by title or alias, else it becomes a new question. Matching uses lookup maps built once per import, so cost is linear in rows. Re-importing a list id replaces that list's membership and entries but never touches progress. The list id for GitHub imports is derived from repo + path, so re-import and refresh update in place.

## Persistence

`localStorage`, split so the common write is small (`storage.ts`):

- `dsa-tracker:v2:catalog`: questions, lists, deletion markers (large, rarely written)
- `dsa-tracker:v2:progress`: progress (small, written on each edit)
- `dsa-tracker:v2:meta`: settings, activity, active list
- `dsa-tracker:github-token`: sync token, kept out of state, exports and sync files

Writes are debounced (350 ms), only changed slices are written, and everything flushes when the tab is hidden. `loadState` migrates the old single-key `dsa-tracker-state-v1`. If storage is full the user gets a toast instead of a silent failure. All state changes go through `update()` in `App.tsx`, which keeps a ref in step with React state so background work always reads the latest.

## Saving, backup and syncing (nothing to export by hand)

Three automatic layers, all built on the **sync bundle** (`sync.ts`):

1. **This browser** (always): `localStorage`, plus `navigator.storage.persist()` so the browser does not evict it.
2. **Backup file** (`backup.ts`, Chromium browsers): Settings -> "Backup file on this computer" -> Choose file, once. The `FileSystemFileHandle` is stored in IndexedDB; the bundle is rewritten 1.5 s after edits settle (and when the tab is hidden), and merged back in on start-up. A browser restart may require a click to re-grant write access: the UI shows "Allow access". Put the file in OneDrive/Dropbox/iCloud and it also syncs between computers with no account or token. Firefox/Safari have no File System Access write support, so they rely on layer 3.
3. **Private GitHub repo** (optional, for localhost <-> GitHub Pages): a private repo, a fine-grained token with Contents read/write on it, and a file path.

`localhost` and `https://<user>.github.io` are different origins with separate `localStorage`, which is why layers 2 and 3 exist.

- **Bundle**: all non-default progress, list definitions, deletion markers, and the questions that no GitHub list will recreate. GitHub-imported lists travel as references (repo + ref + path) and are re-downloaded on the other device; custom lists and file imports travel in full.
- **Merge rule**: per question the newest `updatedAt` wins; lists union with deletion markers honoured. Pushing unions with the remote copy first.
- **Request cost of GitHub sync**: the remote file's `sha`, ETag and last-known content are cached (memory + `localStorage`). After an edit with a known remote version the push is a single request with no read first (`intent: 'edit'`); if GitHub reports a conflict it falls back to read, merge, push (max 3 rounds). A load or focus check is a conditional read that answers 304 for free when nothing changed. Edits are batched: push 8 s after the last edit, never later than 60 s after the first unsynced one; focus checks are at least 2 minutes apart. Failures back off exponentially (30 s up to 10 min) and a rate limit pauses auto-sync until `x-ratelimit-reset`.
- **Manual copies** (optional): progress file export/import (same merge) and a full backup with list contents. Google Sheets is a write-only dump: Google gives a browser app a one-hour token, which is kept in `sessionStorage` and reused; background syncs never open a sign-in window, and once the hour is up they pause (status `needs-auth`) until "Connect and sync" is pressed.
- The token lives under its own `localStorage` key and is never part of state, exports, bundles or the backup file.

## Deploying to GitHub Pages

`vite.config.ts` uses `base: './'` and routing is hash-based, so the build works from any path. `.github/workflows/deploy.yml` lints, tests, builds, and publishes `dist/` on every push to `main`. One-time setup: repo Settings -> Pages -> Source: GitHub Actions. The site is then at `https://<user>.github.io/<repo>/`; link to it from the portfolio. Local use: `npm run dev` or `npm run build && npm run preview`.

## Conventions

- Parsing and state transforms are pure and unit-tested; keep new logic in `importers.ts`, `tracker.ts`, `sync.ts`, `github.ts` and add tests in `src/__tests__/`.
- Progress is global per question; never store progress on a list.
- Every progress edit must set `updatedAt` (use `touchProgress`) or sync cannot order it.
- Table rows are memoised; handlers passed to `ListSheet` must keep stable identities (see `handlers` in `App.tsx`).
- Themes: every colour, radius, font, density and motion value is a CSS variable set per theme in `index.css`; `themes.css` holds each theme's structural differences. New UI uses the tokens and the shared classes (`.btn`, `.field`, `.chip`, `.panel`, `.bar`, `.select`), never hard-coded colours, and must look right in all five themes. Use `Select`, not `<select>`.
- Motion lives in `src/motion.css` and is driven by tokens in `index.css` (`--ease-out`, `--t-enter`, `--stagger`, `--rise`, `--lift`, `--ambient`). Terminal and Minimal zero them, Midnight tones them down, and everything sits under `prefers-reduced-motion: no-preference`. Add `stagger` to a container to cascade its children in; animate only `transform`/`opacity`, and use `backwards` fill so hover transforms still work. `AnimatedNumber` counts stats up and keeps the real value in its `aria-label`.
- Progress invariant: `done` is true exactly when `doneCount > 0`. Use `toggleDoneProgress` / `stepDoneCount` in `tracker.ts`; `normalizeProgress` (`data.ts`) repairs data on load and on sync merge.
- Interview feed (reported follow-ups): `src/feed.ts` is the pure reader (`parseFeedShard`, `buildFeedIndex`, `followUpsFor`); `useFeed` supplies the parsed feed (nothing in production until the loader exists; `localStorage['dsa-tracker:feed-fixture']='1'` loads `feedFixture.ts` in dev only). `FollowUps` renders in the details drawer and returns nothing when `followUpsFor` is null: no data means no heading, badge or placeholder. Practised marks live on the progress record (`followUps`, per variation id, merged key by key in `data.ts#mergeFollowUps`). Data contract: PR #5 plan, section 4.3.

## Known limitations

- Anonymous GitHub API limit (60/hour per IP); scans, dates and sync are written to need very few requests (see above), and a token in Settings raises it to 5,000/hour.
- The backup file needs a Chromium browser; write permission may need one click after a browser restart.
- Private source repos are not supported for import (raw downloads are unauthenticated).
- Sync is last-writer-wins per question; two devices editing the same question's notes at once keep only the newest.
- `localStorage` is about 5 MB. Importing many large company lists (each Amazon "All" list is ~2,000 rows) can approach it; consider IndexedDB if that happens.
- Frequency numbers are not comparable across different sources.
- Legacy `.xls` is not supported; use `.xlsx`.

## Ideas for next steps

- IndexedDB catalog storage; list-level "new since last import" badges after a refresh.
- Spaced-repetition review queue driven by `redo`, confidence, and `lastDoneAt`.
- Optional per-question editing of links, aliases and topics.
