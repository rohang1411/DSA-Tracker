# DSA Tracker

A local-first tracker for DSA practice questions across overlapping lists like NeetCode 150, Striver A2Z, Love Babbar DSA Sheet, and custom lists.

## Features

- Synced progress across every list containing the same question.
- Separate done status and solve count.
- Confidence tracking with four levels.
- Favorites list.
- Smart XLSX, CSV, TSV, JSON, and Markdown import.
- Normalized topic and company metadata for consistent filters.
- Company-wise question lists from imported company metadata.
- Custom list creation.
- Platform links for LeetCode, GeeksForGeeks, InterviewBit, CodeChef, Codeforces, HackerRank, HackerEarth, and NeetCode.
- Platform visibility settings.
- Difficulty, topic, and notes column visibility settings.
- Notes per question.
- Multiple high-personality themes: Claude beige, black, hacker terminal, minimal, and system.
- Dashboard pie charts for completion and difficulty mix.
- Browser-local persistence and JSON export.
- Optional Google Sheets database sync with OAuth configuration.

## Commands

```bash
npm install
npm run dev
npm run build
npm run lint
```

## Documentation

See `docs/project-context.md` for the product scope, architecture, data model, import behavior, and suggested next steps.

## Google Sheets Sync

Create `.env.local` from `.env.example` and set `VITE_GOOGLE_CLIENT_ID` to a Google OAuth web client ID:

```bash
VITE_GOOGLE_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
```

Then restart the dev server and use Settings -> Google Sheets database to paste a spreadsheet link and connect/sync. One OAuth client ID belongs to this app, not to each spreadsheet. You do not need a new client ID for every file or user.
