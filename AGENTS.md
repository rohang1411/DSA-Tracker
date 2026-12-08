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
- Parsing lists: `src/importers.ts` (pure). GitHub access: `src/github.ts`. State transforms: `src/tracker.ts`. Sync: `src/sync.ts`. Persistence: `src/storage.ts`.
- UI: `src/App.tsx` (shell, Dashboard, Settings), `src/components/*` (ImportPanel, CompanyViews, ListSheet). Styles: `src/App.css`, `src/company.css`; theme tokens in `src/index.css`.

## Rules that are easy to break

1. **Progress is per question** (`state.progress[questionId]`), never per list. Lists store membership and list-specific facts (`entries`: rank, frequency, extras).
2. **Set `updatedAt` on every progress change** (`touchProgress`). Sync merges by newest `updatedAt`.
3. **All state changes go through `update()`** in `App.tsx` (it updates a ref synchronously). Do not call `setState` directly for tracker data.
4. **Keep `ListSheet` rows cheap**: `QuestionRow` is `memo`ed; handlers passed down must be stable (`useMemo`/`useCallback`). Do not `JSON.stringify` whole state on render or per keystroke.
5. **Normalise LeetCode URLs** with `normalizeUrl` so the same problem dedupes across sources.
6. **Never put the GitHub token in state, exports, bundles, logs or commits.** It lives under its own `localStorage` key (`storage.ts`).
7. Imported GitHub lists sync as references (repo/ref/path), so a list's `source` must stay accurate.
8. New parsing or merge behaviour needs a test in `src/__tests__/`; use real header shapes (see `importers.test.ts`).

## Testing the UI

Playwright/Chromium works. Intercept `api.github.com` and `raw.githubusercontent.com` with fixtures rather than hitting the network. A good smoke path: scan a repo, import two files for one company, open the company, open a list, tick a question, reload, connect sync, load it on a fresh browser context.

## Git

Develop on a feature branch and open a PR to `main`. Merging `main` deploys to GitHub Pages (`.github/workflows/deploy.yml`).
