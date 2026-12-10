# DSA Tracker

A local-first tracker for DSA interview prep, built around companies. Open a company such as Amazon, pick one of its lists (different GitHub repos, time windows and versions), and track each question: done, solve count, confidence, redo, notes.

## Features

- **Company-first navigation**: Companies -> a company's lists -> a list sheet. Lists sort by most recently updated (upstream commit date), recently imported, size, remaining work, or completion, and filter by time window and source.
- **Import from a GitHub URL**: paste a repo, folder or file link. The app reads the repo tree once and works out the layout by itself (company folders with time-window sub-folders, company folders with `thirtydays`/`3months`/`oneyear`-style files, `amazon_6months.csv` names, one file per company...). Folders and names become companies; time windows become filters. Patterns it has seen are remembered, and re-scans cost almost no GitHub API quota. Question name, link, difficulty, topics, frequency, acceptance and any other column are kept, along with the file's last-updated date. "Refresh from source" re-downloads a list and keeps your progress.
- **Robust parsing**: CSV, TSV, Markdown tables and bullet lists, JSON, XLSX, and plain URL lists.
- **Progress shared across lists**: one record per question, so a question solved in one list is solved everywhere.
- **Tracking**: done, solve count, four confidence levels, redo flag, favorites, notes, last solved.
- **Sheet tools**: filter by status, difficulty, topic, confidence; sort by source order or frequency; "Top N by frequency".
- **Saves itself**: every change is stored in the browser, written to a backup file you pick once (Chromium browsers), and optionally synced through a private GitHub repo. No manual exporting.
- **Four themes** (Claude, Midnight, Terminal, Minimal) that change shape, density, typography and interaction, not just colour; custom dropdowns; platform link visibility and column toggles.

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
2. Go to **Companies**, paste a GitHub link such as `https://github.com/liquidslr/leetcode-company-wise-problems`, press Scan, pick a time window chip or type `amazon` in the filter, select the files, and Import.
3. Open Amazon, open a list, and start tracking.

## Keeping your progress safe

Progress is saved in the browser automatically. For a second copy, go to **Settings -> Saving and backup** and choose a **backup file** once (Chrome, Edge); from then on every change is written to it in the background, and it is merged back in when the app starts. Put the file in OneDrive, Dropbox or iCloud Drive and it also syncs between your computers.

## Syncing localhost and GitHub Pages

The two sites have separate browser storage. To keep them in step, in **Settings -> Saving and backup -> GitHub sync**:

1. Create a **private** empty repo (for example `dsa-tracker-data`).
2. Create a fine-grained personal access token limited to that repo with **Contents: Read and write**.
3. Enter the repo and token on each device and press Connect and sync.

Per question, the newest edit wins. Imported GitHub lists sync as links and are re-downloaded on the other device. Sync is built to be cheap: edits are batched, an unchanged remote file is a free `304`, and pushes after an edit are a single request. The token is stored only in that browser. No account? Use the backup file above, or the optional **Progress** export and **Import and merge**.

## Deploying to GitHub Pages

Set the repo's Settings -> Pages -> Source to **GitHub Actions**. Every push to `main` runs lint, tests and build, then publishes the site at `https://<user>.github.io/<repo>/`. Link to it from your portfolio.

## Documentation

- `docs/project-context.md`: architecture, site map, data model, import and sync design, limitations.
- `docs/implementation-plans/`: written plans for upcoming work (currently the interview-question frequency feed).
- `AGENTS.md`: working rules for AI coding agents.
