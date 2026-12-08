# DSA Tracker

A local-first tracker for DSA interview prep, built around companies. Open a company such as Amazon, pick one of its lists (different GitHub repos, time windows and versions), and track each question: done, solve count, confidence, redo, notes.

## Features

- **Company-first navigation**: Companies -> a company's lists -> a list sheet. Lists sort by most recently updated (upstream commit date), recently imported, size, remaining work, or completion, and filter by time window and source.
- **Import from a GitHub URL**: paste a repo, folder or file link. The app scans it, detects company and time window from the paths, and imports the files you pick. Question name, link, difficulty, topics, frequency, acceptance and any other column are kept, along with the file's last-updated date. "Refresh from source" re-downloads a list and keeps your progress.
- **Robust parsing**: CSV, TSV, Markdown tables and bullet lists, JSON, XLSX, and plain URL lists.
- **Progress shared across lists**: one record per question, so a question solved in one list is solved everywhere.
- **Tracking**: done, solve count, four confidence levels, redo flag, favorites, notes, last solved.
- **Sheet tools**: filter by status, difficulty, topic, confidence; sort by source order or frequency; "Top N by frequency".
- **Sync across devices**: localhost and GitHub Pages stay in step through a private GitHub repo, or by exporting and importing a progress file.
- Themes, platform link visibility, column toggles, full JSON backup.

## Commands

```bash
npm install
npm run dev      # local use at http://localhost:5173
npm test
npm run lint
npm run build    # outputs dist/
```

## Using it

1. Run `npm run dev` (or open your Pages site).
2. Go to **Companies**, paste a GitHub link such as `https://github.com/liquidslr/leetcode-company-wise-problems`, press Scan, type `amazon` in the filter, select the files, and Import.
3. Open Amazon, open a list, and start tracking.

## Syncing localhost and GitHub Pages

The two sites have separate browser storage, so progress is synced explicitly. In **Settings -> Sync between devices**:

1. Create a **private** empty repo (for example `dsa-tracker-data`).
2. Create a fine-grained personal access token limited to that repo with **Contents: Read and write**.
3. Enter the repo and token on each device and press Connect and sync.

Per question, the newest edit wins. Imported GitHub lists sync as links and are re-downloaded on the other device. The token is stored only in that browser. No account? Use **Export progress** and **Import and merge** instead.

## Deploying to GitHub Pages

Set the repo's Settings -> Pages -> Source to **GitHub Actions**. Every push to `main` runs lint, tests and build, then publishes the site at `https://<user>.github.io/<repo>/`. Link to it from your portfolio.

## Documentation

- `docs/project-context.md`: architecture, site map, data model, import and sync design, limitations.
- `AGENTS.md`: working rules for AI coding agents.
