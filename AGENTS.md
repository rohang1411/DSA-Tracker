# AGENTS.md

Guidance for AI coding agents working in this repo. Humans: see `README.md`. Full architecture, site map and data model: `docs/project-context.md` (read it before changing anything non-trivial).

## What this is

DSA Tracker: a Vite + React 19 + TypeScript single-page app, local-first (browser `localStorage`), no backend. Company-first navigation (Companies -> a company's lists -> a list sheet) with progress tracked per question and synced across devices through a private GitHub repo.

## Commands

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # vitest (parsers, import/merge, GitHub paths, sync)
npm run lint       # oxlint
npm run build      # tsc -b && vite build -> dist/
```

Run `npm test`, `npm run lint` and `npm run build` before committing. TypeScript is strict with `noUnusedLocals`.

## Where things are

- Routes and screens: `docs/project-context.md` ("Site map"). Routing is hash-based in `src/App.tsx`.
- Parsing lists: `src/importers.ts` (pure). Repo structure detection: `src/structure.ts` (pure); caches: `src/patternCache.ts`. GitHub access: `src/github.ts`. State transforms: `src/tracker.ts`. Sync: `src/sync.ts`. Persistence: `src/storage.ts`; file auto-backup: `src/backup.ts`.
- UI: `src/App.tsx` (shell, state wiring), `src/components/*` (ImportPanel, CompanyViews, ListSheet, Dashboard, SettingsView, Select). Styles: tokens and themes in `src/index.css`, components in `src/App.css`, per-theme structure in `src/themes.css`.

## Rules that are easy to break

1. **Progress is per question** (`state.progress[questionId]`), never per list. Lists store membership and list-specific facts (`entries`: rank, frequency, extras).
2. **Set `updatedAt` on every progress change** (`touchProgress`). Sync merges by newest `updatedAt`.
3. **All state changes go through `update()`** in `App.tsx` (it updates a ref synchronously). Do not call `setState` directly for tracker data.
4. **Keep `ListSheet` rows cheap**: `QuestionRow` is `memo`ed; handlers passed down must be stable (`useMemo`/`useCallback`). Do not `JSON.stringify` whole state on render or per keystroke.
5. **Normalise LeetCode URLs** with `normalizeUrl` so the same problem dedupes across sources.
6. **Never put the GitHub token in state, exports, bundles, logs or commits.** It lives under its own `localStorage` key (`storage.ts`).
7. Imported GitHub lists sync as references (repo/ref and every file in `source.parts`), so a list's `source` must stay accurate.
11. **One list per source.** Files of one company from one source are one list with `windows` as filters, never one list per file. Import through `importGroup`, not `importList`.
13. **Motion is token-driven.** Put animations in `src/motion.css`, use the motion tokens, animate `transform`/`opacity` only, and keep them under `prefers-reduced-motion: no-preference`. Terminal and Minimal must stay (nearly) still.
14. **`done` ⇔ `doneCount > 0`.** Change it through `toggleDoneProgress` / `stepDoneCount`; never set one without the other.
15. **Feed UI shows nothing without data.** Every follow-up surface must render `null` when `followUpsFor` returns null; never add a placeholder, empty heading or zero badge. No LLM calls and no per-question fetches in the UI.
12. **Google sign-in only from a click.** Background Sheets syncs must call `syncTrackerToGoogleSheets(..., { interactive: false })`; never request a token on a timer or effect.
8. New parsing or merge behaviour needs a test in `src/__tests__/`; use real header shapes (see `importers.test.ts`). New repo layouts or window names go in `structure.test.ts` as a fixture of paths.
9. **Mind the GitHub API budget.** Never add per-file API calls to a scan or import; use the tree response, the ETag-conditional paths, and the date cache. Sync must stay at one request per edit batch and free (304) when idle. Auto work must back off on errors and rate limits.
10. **UI uses tokens and shared classes only**; check every change in all five themes (Claude, Claude Dark, Midnight, Terminal, Minimal). Use the custom `Select`, never a native `<select>`.

## Testing the UI

Playwright/Chromium works. Intercept `api.github.com` and `raw.githubusercontent.com` with fixtures rather than hitting the network. A good smoke path: scan a repo, import two files for one company, open the company, open a list, tick a question, reload, connect sync, load it on a fresh browser context.

## Git

Develop on a feature branch and open a PR to `main`. Merging `main` deploys to GitHub Pages (`.github/workflows/deploy.yml`).
