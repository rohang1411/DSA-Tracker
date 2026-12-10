# Implementation plan: self-maintaining "recently asked interview questions" feed with frequency and variations

Status: plan only, nothing built yet. Written 2026-12-09 for Rohan, to be built after sign-off.
Fits the current architecture: static site on GitHub Pages and localhost, local-first state, private GitHub repo for sync, Google Sheets as a write-only backup. See `docs/project-context.md` and `AGENTS.md`.

---

## 0. Summary (read this first)

**What Rohan asked for.** A list of recently asked interview questions that keeps itself up to date, counts how often each question shows up, recognises when a post describes a *variation* of a known question (and bumps that question's frequency), keeps the variations (exact wording, what the interviewer changed) and links to every source post, sorts by frequency, and does all this without burning LLM calls.

**What the research says (details in section 2).**

1. **There is no free, structured, legally clean feed of "reported interview questions with frequency" to just consume.** The closest things are:
   - The GitHub LeetCode company-tag dumps (liquidslr, snehasishroy, dr-o-ne and others). They are freely downloadable, already the format this app imports, and refreshed every few weeks to months. But they are *LeetCode company-tag counts*, not counts of interview reports, and they only cover LeetCode problems.
   - Hack2Hire and 1point3acres' own question banks, which are exactly the product Rohan describes. Hack2Hire's public pages show "last reported" and report counts, but its Terms of Service prohibit scraping, copying and using the data competitively. 1point3acres hides post bodies behind points/VIP and sells its own question bank.
2. **The sources Rohan named are mostly closed to automated collection.** Blind and LeetCode forbid crawling/scraping in their terms. LinkedIn forbids bots and won a breach-of-contract ruling against a scraper. Reddit's public Data API stops taking new applicants after 2026-10-31 and is scheduled to close in March 2027, and Reddit RSS was scheduled to end 2026-11-13. Only X (paid, about $5 per 1,000 posts), Hacker News (free, low signal) and GitHub (free) are open to automation, and they carry little interview-question signal.
3. **So the honest design is a "capture-first" pipeline**, not a crawler:
   - **Tier A, automatic and clean:** the GitHub dataset dumps (weekly snapshot, diffed to detect "newly reported"), plus optional low-volume APIs (X, Hacker News, GitHub search).
   - **Tier B, human-in-the-loop capture (the main source of truth):** Rohan reads a post on Blind, 1point3acres, Reddit, LeetCode Discuss, LinkedIn or Hack2Hire in his own browser, and sends it to the app with one click (in-app form, bookmarklet, or GitHub issue form). That is ToS-safe for automated access, handles login-walled sites, and is high quality. The cost is that volume depends on Rohan's effort.
   - **Tier C, optional and off by default:** adapters for sites whose terms forbid scraping. The plugin interface supports them, but they ship disabled and are Rohan's explicit call (section 15).
4. **LLM use can be tiny.** Everything that can be decided with URLs, LeetCode slugs/ids, title and alias matching, lexical similarity and a small local embedding model (bge-small, CPU) is decided without an LLM. The LLM (Claude Haiku 5.5) is used only to (a) extract question statements from long free-text or Chinese posts, (b) judge the small grey zone of near-matches, and (c) write one-off catalogue glosses. Default cost is $0 (profile Z, no LLM); with the optional LLM fallback on, under about $1 per month at expected volume, with a hard monthly cap (sections 9 and 9.1).
5. **Accuracy comes from asymmetric caution.** A wrong merge corrupts counts and is hard to notice; a missed merge is cheap to fix. So auto-merge requires a high-precision gate (calibrated classifier, margin over the runner-up, guard rules for sibling problems like "II/III", "min/max"), everything uncertain goes to a review queue in the app, and every decision is logged and reversible. Counts are *derived* from immutable reports, never incremented in place.

6. **Second research pass (2026-12-09, section 2.5) changed two things.** (a) Every aggregator that publishes per-question report counts (Hack2Hire, HelloInterview with 14,766 reports, the 1point3acres bank) forbids scraping in its terms, so the pattern holds: no clean automatic route to them. (b) The biggest LLM saving is to move question extraction to **capture time**: when you clip a post, the app suggests questions with a rule-based matcher (no LLM) and you confirm in one click. That removes the LLM from the normal path entirely. The plan now has a **$0 profile** (no LLM, no paid API; only free Actions minutes) as the default, with the Haiku fallback as an opt-in (section 9.1).

**Expect honest numbers.** With Tier A+B the number of reports per question will be small (single digits for most). The UI therefore shows report counts, number of independent sources, recency, and the LeetCode tag count side by side, and labels them as "reports", not "times asked".

**Decisions needed from Rohan** are listed in section 17. The recommended defaults are in bold there.

---

## 1. Goals, non-goals, interpretations

### Goals

- G1. Maintain a canonical list of interview questions with per-question frequency over windows (30d, 90d, 1y, all), per company, sortable.
- G2. Detect that a new report is a paraphrase or variation of an existing question; increment that question; store the variation with its wording, the "delta" (what changed) and source links.
- G3. Store links to every source post (and only links plus short excerpts, not mirrored bodies).
- G4. Self-maintaining: scheduled runs, no manual steps except optional capture and review.
- G5. Minimal LLM calls and tokens; every call cached, batched, budgeted.
- G6. Accuracy and quality over scale: measured precision/recall for dedupe, reproducible runs, audit trail, reversible merges.
- G7. Fit the app: static hosting, GitHub as the only backend, no new always-on server, GitHub API budget respected (AGENTS rule 9).

### Non-goals (v1)

- Behavioural and system-design questions (schema has a `kind` field so they can be added later; v1 is coding questions, which matches the app).
- Serving millions of users. Scale is not a constraint now; the design keeps data in static files so a CDN could serve it, but nothing is built for it.
- Mirroring or republishing source post text.
- Answers/solutions.

### Interpretations of the speech-to-text names

The request was dictated, so several names were garbled. This plan reads them as follows; please correct if wrong.

| As dictated | Read as | Notes |
| --- | --- | --- |
| "Hack to Hire" | **Hack2Hire** (hack2hire.com) | Candidate-reported company-tagged question bank. Confirmed to exist. |
| "Brackhub" | **Blind / TeamBlind** (teamblind.com) | Most likely. Also plausible: Glassdoor or GitHub. If GitHub was meant, Tier A already covers it. |
| "1.3acres.com" | **1point3acres** (1point3acres.com, 一亩三分地) | Chinese-language forum, the largest source of 面经 (interview reports). |
| "HackerRank-type" (from the project brief) | Not a source | HackerRank is an assessment platform, not a crowd-sourced report site. Its problems can still appear as *questions*; it is already a supported `Platform` in the app. |
| "Reddit, LeetCode, LinkedIn, Twitter" | r/leetcode, r/cscareerquestions, LeetCode Discuss "Interview" section, LinkedIn posts, X | See section 2. |

---

## 2. Research: what already exists, and what we may legally and practically use

Research was done on 2026-12-09 using web search and page reads. "Verified" means the page text was read in this session. "Reported" means only seen in search excerpts or third-party summaries. "Not verified" means I could not read the primary source. The research sandbox could not open Hack2Hire, Blind, 1point3acres or LeetCode directly (host-blocked), so their terms were read through a page-reader service; I did not test any site's `robots.txt` myself.

### 2.1 Existing datasets and aggregators (consume these first)

| Resource | What it gives | Freshness | Terms/licence | Verdict |
| --- | --- | --- | --- | --- |
| [liquidslr/leetcode-company-wise-problems](https://github.com/liquidslr/leetcode-company-wise-problems) (36.7k stars) | Per company CSVs by window (30 days, 3 months, 6 months, more than 6 months, all), with frequency, acceptance, link, topics. Based on LeetCode company tags. | Verified: last commit Oct 21 2026 ("Update Problem [Oct 20]"); 13 commits total. | No licence seen on the repo page. Data derives from LeetCode Premium tags. | **Use (Tier A).** Already imported by this app. |
| [snehasishroy/leetcode-companywise-interview-questions](https://github.com/snehasishroy/leetcode-companywise-interview-questions) | Same idea, per-company folders. | Verified: folders updated Aug 15 2026 ("Update problems as of 12 July"). | None seen. | **Use (Tier A).** Second opinion and cross-check. |
| [dr-o-ne/leetcode-company-problem-frequency](https://github.com/dr-o-ne/leetcode-company-problem-frequency) and its UI [leet-compass](https://github.com/dr-o-ne/leet-compass) | "Track how often LeetCode problems appear in company interviews over time". | Verified: repo last commit Feb 22 2026, 4 commits, small. | None seen. | Read-only reference for how they model "over time"; low priority. |
| [krishnadey30/leetcode-questions-companywise](https://github.com/krishnadey30/leetcode-questions-companywise) (20.3k stars), [xizhang20181005/Leetcode_company_frequency](https://github.com/xizhang20181005/Leetcode_company_frequency) | Older company-sorted lists. | Reported as old. | None seen. | Optional backfill only. |
| RelevantLeetcode (site from an r/leetcode post: "most frequent leetcode questions asked by companies") | Aggregated frequency site. | Not verified (the post could not be read). | Unknown. | Ask the author where the data comes from; likely the same tag dumps. |
| [Hack2Hire question bank](https://www.hack2hire.com/question-bank) | The product Rohan describes: per company, per question, "Asked by", stage (OA/Screening), difficulty, "last reported", "100+ candidate reports", updated daily (page said "Updated: Dec 9, 2026"). Membership $32/mo (reported). | Verified. | **Verified, [Terms of Service](https://www.hack2hire.com/legal/terms): users may not "scrape data" with automated agents, may not "copy, reproduce, republish... scrape, or create derivative works", and may not "use Hack2hire's information for competitive purposes".** | **Do not automate.** Possible: Rohan reads it as a member and clips items by hand (Tier B), or Rohan asks them for an export/partnership. |
| [1point3acres interview bank](https://www.1point3acres.com/interview) (Premium) | "Track fresh real interview questions" for 400+ companies, high-frequency filter by company. | Verified exists. A sample forum post showed body text hidden behind a score above 188 / VIP. | Terms not verified. | **Do not automate.** Tier B only (Rohan reads while logged in, clips). |
| Kaggle / Hugging Face datasets of interview reports | Searched; nothing relevant, current and licensed was found. | n/a | n/a | No usable dataset found. Re-check Hugging Face at build time (the `hub/datasets` search is cheap). |
| A Reddit post from someone who "scraped the LeetCode discussion tab and structured the interview experiences using Gemini 2.5 Pro" | Proof the extraction is doable with an LLM; no reusable dataset seen. | Reported. | LeetCode terms forbid scraping. | Reference only. |

### 2.2 Source-by-source feasibility (automatic collection)

| Source | Automatable? | Evidence | Plan |
| --- | --- | --- | --- |
| **Blind (TeamBlind)** | No | Verified, [Terms of Use](https://us.teamblind.com/setting/term): prohibits "Crawling, scraping, data mining, data extracting, duplicating, copying... any part or all of the Service or Content... whether through automated or manual means." No public API found. | Tier B capture of posts Rohan reads; store link + short excerpt. |
| **1point3acres** | No | Body text login/points-gated (verified on a sample thread); terms not verified; sells its own bank. Chinese text. | Tier B. Chinese posts go to LLM extraction (section 7.3). |
| **Hack2Hire** | No | Verified ToS above. | Tier B only (export email dropped). |
| **LeetCode Discuss** (Interview section) | No | Verified, [LeetCode ToS](https://leetcode.com/terms/): "Activities such as 'crawling,' 'scraping,' or 'spidering' any part of the Service... are strictly forbidden." Third-party note says robots.txt disallows `/api/` (not verified). | Tier B. The company-tag dumps already carry LeetCode's own signal. |
| **Reddit** | Not durably | Reported (several third-party write-ups citing Reddit admin posts on r/redditdev, 2026-08-05 and 2026-09-30; I could not open the primary posts): new public Data API requests closed **2026-10-31**; unregistered apps start losing access **2027-01-12**; public access closes **March 2027**; RSS support ends **2026-11-13** (a Nov 16 forum report says subreddit feeds still returned items). Free tier was 100 QPM per OAuth client for approved non-commercial use ([Data API Terms](https://redditinc.com/policies/data-api-terms)). Community archives (Arctic Shift, PullPush) exist, but one r/redditdev thread says Arctic Shift "no longer works" (snippet only, not verified), and Reddit has called Pushshift a violation of its terms. Paid scraper APIs exist (cost per call, ToS grey). | Do **not** build on Reddit in v1. Tier B capture of posts Rohan reads. Optional later: one-time historical backfill if a legitimate archive is still available (decision, section 17). |
| **LinkedIn** | No | The [User Agreement prohibits bots and automated access](https://www.linkedin.com/blog/member/trust-and-safety/update-hi-q-legal-proceeding); in hiQ v. LinkedIn the court held the agreement prohibited scraping and hiQ was found to have breached it ([Ninth Circuit opinion](https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/18/17-16783.pdf)). | Tier B only. |
| **X (Twitter)** | Yes, paid | [Official API](https://docs.x.com/x-api/getting-started/pricing): $0.005 per post read ($5 per 1,000), pay-per-use, capped at 3M reads a month. Third-party readers are cheaper but ToS grey. | Optional Tier A adapter, off by default, hard monthly spend cap (e.g. 1,000 posts = $5). Expected yield is low (short posts rarely contain a full question). |
| **Hacker News** | Yes, free | Official Algolia HN Search API, no key; a query returns at most 1,000 hits (reported). | Optional Tier A adapter; low interview-question yield. |
| **GitHub** (repos/issues with interview write-ups) | Yes | REST search API; code search needs auth; search is rate limited (10/min unauthenticated, reported). | Optional Tier A adapter; mostly links to blog-style experiences. |
| Dev.to, GeeksforGeeks interview experiences, Medium | Not checked | Candidate sources with real volume (GfG especially). | **Check each one's terms and API before enabling.** Not part of v1. |

**Conclusion.** The goal "fetch from Hack2Hire, Blind, 1point3acres and the rest automatically" cannot be met cleanly. The plan delivers the same *outcome* (a self-maintaining, frequency-sorted list with variations and links) through consumable datasets plus assisted capture, and keeps a plug-in seam for anything Rohan later decides to turn on or negotiate.

### 2.3 Models for local matching (CPU, in CI)

From a model comparison read on 2026-12-09 ([supermemory ranking](https://supermemory.ai/blog/best-open-source-embedding-models-benchmarked-and-ranked/), MTEB English retrieval): bge-small-en-v1.5 (MIT, 33.4M params, 384 dims, 512 tokens, 53.86), granite-embedding-small-english-r2 (Apache-2.0, 47.7M, 384 dims, 8,192 tokens, 53.93), all-MiniLM-L6-v2 (Apache-2.0, 22.7M, 384 dims, 256 word pieces, 42.92). All run on a CI CPU. Two independent write-ups agree that small models are enough and that you must test on your own corpus (["evaluate on your corpus"](https://medium.com/@saliimranz12/embedding-models-compared-what-actually-matters-for-rag-f17881893901)). Plan: pick **bge-small-en-v1.5** as default. Phase 0 compared it with granite-small on the Amazon sibling pairs: bge-small separates better and has far fewer false near-matches among random pairs, so granite-small is dropped unless long texts matter ([results](phase-0-spike-results.md)).

### 2.4 LLM pricing used for estimates

From the Claude API reference available in this session (cached 2026-11-03; re-check before building): Claude Haiku 5.5 (`claude-haiku-5-5`) $0.10 input / $0.50 output per million tokens for prompts up to 100K; Message Batches 50% cheaper; prompt-cache reads about 0.1x input price; structured outputs via `output_config.format` (JSON schema). Claude Sonnet 5.5 (`claude-sonnet-5-5`) $2 / $10, used only as a rare escalation.

### 2.5 Second research pass: more places to get questions, and free LLM options

Added 2026-12-09 after the request to look wider. Same labels as above (Verified / Reported / Not verified).

**More aggregators with per-question counts (all closed to scraping, so Tier B clipping only):**

| Site | What it shows | Terms |
| --- | --- | --- |
| [HelloInterview community question database](https://www.hellointerview.com/community/questions) | Verified on the page: "14,766 total reports", per question "Reported by 123 users", "Last Asked Mid November, 2026", company, level and round tags. The richest recency+frequency display seen. | Verified, [Terms of Service](https://www.hellointerview.com/terms) 3.3: no software, automated agents or scripts "to generate automated searches, requests, or queries to (or to strip, scrape, or mine data from) the Site" (public search engines excepted); no copying, reproducing or downloading; no viewing "with the objective of laying groundwork for a similar or competitive... product". |
| [InterviewSolver](https://interviewsolver.com/interview-questions) | "41,100+ real coding interview questions", per-company counts (Google 2,344, Amazon 2,011...). Looks like the same LeetCode company tags again, not independent reports. | Not checked. Treat as derived, not a new signal. |
| [GeeksforGeeks interview experiences](https://www.geeksforgeeks.org/interview-experiences/company-interview-corner/) | Large archive of per-company write-ups, India-heavy. | Not checked. Candidate for Tier B clipping, or Tier A if their terms allow it. |
| [algofor2/bigtech-interview-insights](https://github.com/algofor2/bigtech-interview-insights) and a fork | GitHub repos claiming "frequency and trend insights typically locked behind paywalls" (15 stars, updated Jan/Feb 2026). | Provenance unclear and possibly derived from paywalled sites. Do not ingest without checking where the data comes from. |

**More automatable, ToS-friendly sources (all low volume, none a substitute for the above):**

| Source | Access | Notes |
| --- | --- | --- |
| Dev.to (Forem API) | Free public API listing articles by tag (`interview`, `leetcode`), also available as a typed provider in Firecrawl's catalogue | Blog-style experiences with real question text; needs the extraction step. Terms not read. |
| Hashnode | Public GraphQL API | Same idea; terms not read. |
| Hacker News, GitHub search, X | As in 2.2 | Unchanged. |
| Hugging Face datasets | Searched ("interview questions leetcode", "interview experience") | Nothing useful: one 97-problem LeetCode list and two unrelated sets. No dataset of reported interview questions exists there. |
| Google Alerts as a discovery feed | Idea: alerts for `"asked in interview" site:teamblind.com` etc. delivering new URLs without any scraping by us | **Not verified**: Google dropped RSS delivery from Alerts in 2013 and I could not confirm it is back. Email delivery would need a parser. Low priority. |
| Common Crawl (historical backfill) | Free monthly web archives | Not researched; JS-rendered sites (LeetCode Discuss) are poorly covered; data is not recent. Backfill idea only. |

**Free or near-free LLM options (only matter if an LLM is used at all):**

| Option | Finding | Verdict |
| --- | --- | --- |
| GitHub Models (free inference inside Actions) | **Verified retired**: the [GitHub docs page](https://docs.github.com/en/github-models) says "As of July 30, 2026, GitHub Models has been fully retired... inference API [is] no longer available to any customer." | Not an option. Older guides still describe it. |
| Gemini API free tier | Reported: free quota on Flash-Lite-class models at roughly 5 to 15 requests per minute; Google's pricing page lists free-tier input as free. **Verified in the [Gemini API Additional Terms](https://aistudio.google.com/docs/terms)**: on unpaid quota Google "uses the content you submit... and any generated responses to provide, improve, and develop Google products and services", and human reviewers may read inputs and outputs. | Usable as a zero-cost backend for rare calls, but captured posts would be sent to Google for training/review. Only for text you are comfortable sharing; not the default. |
| Small local model on the Actions CPU runner (llama.cpp / ONNX, 1 to 2B parameters) | Not measured. CPU generation is slow (a few tokens per second is typical), so only for tens of short calls per run. | Possible Phase 2 spike if a no-key fallback is wanted; quality for pair judging is unproven. |
| Claude Haiku 5.5 | $0.10 / $0.50 per MTok (section 2.4) | Cheapest paid path; cost in section 9. |

**Takeaway.** No source gives the aggregators' counts cleanly. The better idea is not another source but a better *capture* step (section 6.3 step 0 and 11.2), which also makes the LLM unnecessary on the normal path.

---

## 3. Architecture

```
                         ┌──────────────────────── Rohan's browser ───────────────────────┐
  Blind, 1p3a, Reddit,   │ read post  →  [Capture]  bookmarklet / in-app form / mobile      │
  LC Discuss, LinkedIn,  │                │ (selected text + URL; no scraping, no token in URL)
  Hack2Hire (logged in)  └────────────────┼─────────────────────────────────────────────────┘
                                          ▼  contents API PUT (one new file per capture)
 ┌────────────────────────── private repo: dsa-interview-feed (data) ──────────────────────────┐
 │ main:  inbox/*.json   reports/YYYY-MM.jsonl   state/*   eval/gold/*   .github/workflows/     │
 │ feed-dist (orphan branch, force-pushed each run): manifest.json, shards/*.json, stats.json   │
 └──────────▲───────────────────────────────────────────────────────────────────────┬──────────┘
            │ cron nightly · push to inbox/** · weekly dataset snapshot · manual      │ conditional GET (ETag/304)
            │                                                                         ▼
 ┌──────────┴───────────── GitHub Actions (Node 22, CPU only) ─────┐      ┌──── DSA Tracker app (Pages / localhost) ────┐
 │ checkout pipeline code from rohang1411/DSA-Tracker @ pinned tag │      │ #/reported view, Add report, Review queue   │
 │ adapters → normalize → extract → match → cluster → aggregate →  │      │ reuses ListSheet, Select, tokens, 4 themes  │
 │ publish. LLM only through budgeted, cached, batched client.     │      │ feed cache in IndexedDB; progress sync unchanged│
 └──────────────────────────────────────────────────────────────────┘      └──────────────────────────────────────────────┘
```

### 3.1 Where things live

- **Pipeline code**: new top-level `pipeline/` folder in the existing `rohang1411/DSA-Tracker` repo (TypeScript, Node 22, same Vitest and oxlint toolchain). It imports the app's pure helpers (`normalizeUrl`, `canonicalQuestionId`, `parseListText`, `slugify` from `src/importers.ts`) so LeetCode links dedupe identically in the pipeline and the app (AGENTS rule 5). Pipeline code never imports React.
- **Data and workflows**: a **separate private repo**, suggested name `dsa-interview-feed`. Reasons: (1) reports contain short excerpts of third-party posts, which should not be published; (2) the app already knows how to talk to a private repo with a fine-grained token; (3) pipeline commits would otherwise spam the app repo's history and trigger Pages deploys. One fine-grained token can cover both the existing progress repo and this one (Contents read/write).
- **Workflow location** (decision): *Option A (recommended)* workflow in the private data repo, checking out the public app repo at a pinned tag for code. Simple secrets and permissions, bot commits keep the repo "active". *Option B* workflow in the public app repo with a PAT secret to the private repo: runs free on public-repo minutes but needs a broader PAT and risks the 60-day inactivity auto-disable of scheduled workflows. Private repos get a monthly free-minutes quota (verify the current plan); the estimated usage (about 150 to 400 min/month) fits. Revisit if minutes run short.
- **Published output** goes to an orphan branch `feed-dist` that is force-pushed on each run, so history does not accumulate (software-engineer review item). The app reads `feed-dist` files through the contents API with ETags.

### 3.2 Why not a server, a database or Google Sheets

- No always-on server: Pages is static and cron-on-Actions is enough for nightly freshness.
- Git files give free versioning, review (PRs for state changes), reproducibility and an audit trail.
- Google Sheets stays a *mirror*, not a source of truth: the existing write-only export (`sheetsSync.ts`) can gain an "Export Reported list to Sheet" button later (Phase 3). The feed is fully reproducible from git, so the Sheet needs no backup logic of its own.
- Supabase and Vercel connectors exist in Rohan's environment, but they would add a second backend, cost and a login story. Not needed for a single-user feed. Revisit only if the feed becomes multi-user.

---

## 4. Data model

All files are JSON/JSONL, UTF-8, `schemaVersion` on every top-level file, keys sorted and floats rounded so reruns are byte-identical when nothing changed.

### 4.1 Immutable inputs

```ts
// reports/YYYY-MM.jsonl, append-only, one line per Report. Never rewritten except by explicit "redact" ops.
type Report = {
  id: string                 // r_ + base32(sha1(source + ':' + sourceNativeId))  (stable; not content-derived)
  source: SourceId           // 'inbox' | 'gh-leetcode-liquidslr' | 'x' | 'hn' | 'github' | ...
  sourceKind: 'dataset' | 'api' | 'capture'
  url: string                // canonical post URL (normalised, tracking params stripped)
  urlDomain: string          // 'teamblind.com'
  capturedAt: string         // ISO UTC
  postedAt?: string          // ISO, if known
  askedAt?: { date: string; precision: 'day' | 'month' | 'year' | 'unknown' }  // when the interview happened
  company?: string           // canonical company slug (normalizers.ts)
  role?: string              // 'swe' | 'sde1' | 'sde2' | 'senior' | 'intern' | 'newgrad' | ...
  round?: 'oa' | 'screen' | 'onsite' | 'virtual-onsite' | 'unknown'
  lang: 'en' | 'zh' | 'other'
  excerpt: string            // <= 1,200 chars of the user-captured text; may be empty for dataset rows
  excerptHash: string        // sha1 of normalised excerpt (cache key for LLM/embeddings; also exact-dup detector)
  hints?: { leetcodeUrls: string[]; leetcodeNumbers: number[] }  // from regex pass
  captureNote?: string       // Rohan's own words ("they changed it to a stream")
}
```

Privacy rules: no usernames, no emails, no profile URLs; the excerpt is the only third-party text stored and is capped. Long text never leaves the private repo.

### 4.2 Derived (rebuildable) state

```ts
// state/questions.json  (source of truth for identity; small, reviewed in PRs)
type CanonicalQuestion = {
  id: string                 // 'lc:<slug>' for LeetCode, 'x:<base32 hash of first report>' otherwise. Never reused.
  appId: string              // id the app uses: the LeetCode slug (same as canonicalQuestionId) or 'x-<hash>'
  kind: 'coding'             // reserved: 'system-design' | 'behavioral'
  title: string
  gloss: string              // 1-2 sentence description in our own words (see 7.1); used for matching only
  leetcode?: { slug: string; number?: number; difficulty: 'Easy'|'Medium'|'Hard'; topics: string[]; url: string }
  aliases: string[]          // learned/curated names ("lru cache", "implement lru")
  mergedInto?: string        // set when this id was merged away (redirect; app re-keys progress)
  createdAt: string
}

// state/variations.json
type Variation = {
  id: string                 // v_ + hash(questionId + normalisedStatement)
  questionId: string
  statement: string          // short normalised statement of this wording (<= 280 chars, extracted from the post)
  relation: 'same' | 'variation'   // same problem reworded vs changed constraint/follow-up
  deltaTags: string[]        // 'follow-up', 'space-O(1)', 'streaming', 'sorted-input', 'concurrency', 'k-large', ...
  deltaText?: string         // diff highlight (cheap) or one-line LLM summary (rare)
  reportIds: string[]
  createdAt: string
}

// state/assignments.jsonl: one line per (report, extracted question mention)
type Assignment = {
  reportId: string
  mentionIdx: number         // a report can mention several questions
  mentionText: string        // the extracted span (verbatim from excerpt, <= 280 chars)
  questionId: string | null  // null = rejected / not a question
  variationId?: string
  method: 'lc-url' | 'lc-number' | 'title-exact' | 'alias' | 'lexical+embed' | 'rerank' | 'llm' | 'human' | 'dataset'
  score: number              // calibrated probability that the assignment is correct
  decidedAt: string
  pipelineVersion: string
  modelId: string            // embedding model + revision hash
}

// state/decisions.jsonl: human decisions (from the Review queue), append-only, highest priority
type Decision = { id: string; at: string; kind: 'merge'|'split'|'not-a-question'|'alias'|'assign'; payload: unknown; by: 'rohan' }

// state/tag-snapshots/YYYY-MM-DD.json: LeetCode company-tag datasets (Tier A), kept separate from reports
type TagSnapshot = { dataset: string; fetchedAt: string; sourceUpdatedAt?: string; rows: { company: string; window: '30d'|'3m'|'6m'|'gt6m'|'all'; slug: string; frequency: number }[] }

// state/llm-cache.jsonl: { key: sha1(promptVersion + inputHash), output, tokensIn, tokensOut, at }
// state/review-queue.json: items the pipeline could not decide, with candidates and scores
// state/budget.json: monthly ledger of LLM calls/tokens/$ and X API spend
```

### 4.3 Published output (`feed-dist` branch)

```
manifest.json            { schemaVersion, generatedAt, pipelineVersion, modelId, counts, shards:[{path, sha, bytes, scope}], sources:[{id, tier, lastOkAt, status}], windows:['30d','90d','1y','all'] }
shards/all-<hash>.json   sorted array of FeedQuestion (target < 900 KB per shard; split by company if larger)
shards/company-<slug>-<hash>.json
redirects.json           { 'x:old': 'x:new', ... }   // merged-away ids so progress can be re-keyed
stats.json               run report: counts per stage, LLM calls/tokens/$, auto-resolution %, review queue size, adapter health
```

```ts
type FeedQuestion = {
  id: string; appId: string; title: string; difficulty?: string; topics?: string[]; url?: string  // LeetCode URL if any
  counts: { w30: number; w90: number; y1: number; all: number }      // independent reports by askedAt window
  byCompany: Record<string, { w30: number; w90: number; y1: number; all: number; lastAskedAt?: string }>
  hot: number                       // recency-weighted score, half-life 90 days
  independentSources: number        // distinct domains
  firstSeenAt: string; lastAskedAt?: string
  tagCounts?: Record<string, { window: string; frequency: number }[]>   // Tier A LeetCode-tag signal, per company
  newIn30dTag?: string[]            // companies where the question newly entered the 30-day tag file this week
  variations: { id: string; statement: string; relation: 'same'|'variation'; deltaTags: string[]; deltaText?: string
                reports: { url: string; domain: string; askedAt?: string; company?: string; round?: string }[] }[]
  confidence: 'high' | 'medium' | 'low'   // from assignment scores + number of independent sources
}
```

**Contract with the follow-ups UI (agreed with the UI thread, 2026-12-09).** The UI reads `FeedQuestion` directly, so these are guarantees, not hints:

- `appId` equals the LeetCode slug (the app's `canonicalQuestionId`) for every LeetCode question; `x-<hash>` otherwise. Never anything else.
- Every `variations[].reports[]` entry carries `company` and `round` whenever they are known; they are omitted only when the post does not say. Unknown values are left out, never guessed.
- `deltaText` is at most about 120 characters (truncated at a word boundary, full diff kept in the data repo).
- `variations[].id` is stable across reruns: derived from the hash of the normalised statement plus its base question's id, so a rerun with unchanged inputs yields byte-identical ids. A merge or split records the old id in `redirects.json`.
- A question with no variations simply has an empty `variations` array; the UI renders nothing for it, so the pipeline never emits placeholder content.
- Optional `shards/index-<hash>.json`: a tiny map `appId -> { variations: n, reports: n, hot }` (a few tens of KB) so row badges load without the large shards. Listed in `manifest.json` like any shard; the pipeline builds it in the same run.

Frequencies are never stored as mutable counters. Every run recomputes counts from `reports` + `assignments`, so a rerun, a replay or a deleted report cannot double count (software-engineer review item).

---

## 5. What "frequency" means (definitions)

- **Report**: one candidate's account of one interview (one post or one captured note), possibly mentioning several questions.
- **Independent report**: reports collapsed when they are the *same experience seen twice* (cross-post, repost, same text on two sites). Two reports are collapsed only if same company, `askedAt` within 14 days, and either identical canonical URL, near-identical text (simhash distance <= 6 bits, to be calibrated) or an explicit "originally posted at" link. Two different candidates asking the same question in the same week are *not* collapsed (different text, different URL).
- **Frequency of question Q in window W**: number of independent reports with a mention assigned to Q (as exact wording or as a variation), with `askedAt` (falling back to `postedAt`, then `capturedAt`) inside W. A report that mentions Q twice counts once.
- **Exact vs total**: each question shows `total` (includes variations) and, in the drawer, how many were same-wording vs variations. This matches Rohan's rule that a variation increases the question's frequency while keeping the variation list.
- **Hot score**: sum over independent reports of `0.5^(ageDays/90)`. Default sort is 90-day count, with hot score as a tie-breaker; both are selectable.
- **Tag count** (Tier A): LeetCode company-tag frequency from the GitHub dumps. Shown as a separate column and never added to report counts, because it measures something different (tag votes, different scale per source, see `docs/project-context.md` limitation on frequency scales).
- **Confidence badge**: high = at least 2 independent domains and all assignments scored >= 0.95; low = a single report or any assignment below 0.8.
- **Known biases, shown in the UI help text**: people who post are not a random sample of interviews; popular companies are over-represented; people name problems loosely; counts are of *reports*, not of times asked.

---

## 6. Pipeline

Single CLI, stages are pure functions over files, so each is unit-testable and re-runnable: `pipeline ingest | process | publish | eval | review-apply`.

```
ingest ──► normalize ──► (dedupe reports) ──► segment+extract ──► catalogue lookup ──► match ──► cluster/variation ──► aggregate ──► publish
 adapters   text, URLs     exact + simhash     regex first,         LC slug/number/    cascade     new Q or variation       counts from      shards,
 (Tier A    company,       collapse            LLM last             title/alias        (7.2)       + delta                  reports          manifest
  and B)    date, lang
```

### 6.1 Ingest (adapters)

Each adapter implements `fetchNew(since): AsyncIterable<RawItem>` and a contract test against recorded fixtures. `config/sources.yml` is the registry: `id, tier, enabled, tosReviewedAt, rateLimit, monthlyBudget, notes`. Disabled by default: anything in Tier C. A failing adapter never fails the run: it records `status: error` in `stats.json`, the previous data stays, and after 3 consecutive failures the run opens (or updates) one GitHub issue.

| Adapter | Tier | Mechanism | Frequency |
| --- | --- | --- | --- |
| `gh-leetcode-*` | A | `raw.githubusercontent.com` file downloads (no REST quota) of the company CSVs, parsed with the app's `parseListText`; the repo tree via one ETag-conditional call to discover files, reusing `structure.ts` logic. Stored as `TagSnapshot`, diffed against the previous snapshot to produce `newIn30dTag`. | weekly |
| `inbox` | B | Files `inbox/<uuid>.json` written by the app/bookmarklet/issue form. One file per capture, so concurrent writers never conflict. | on push + nightly |
| `x` | A (paid, optional) | Official recent-search endpoint with a narrow query (`("asked" OR "interview") (leetcode OR "coding round") -is:retweet lang:en`), `since_id` cursor, hard cap of N posts per run and a monthly dollar cap in `budget.json`. | nightly, off by default |
| `hn` | A (optional) | Algolia `search_by_date`, `numericFilters=created_at_i>last`, tags `story,comment`. | weekly, off by default |
| `github-search` | A (optional) | Search API for repos/issues/markdown with interview-experience keywords; stores link and title only. | weekly, off by default |
| `partner:*` | C | Placeholder for an export/feed granted by a site. | n/a |

### 6.2 Normalize

- URL canonicalisation: strip tracking params, resolve known mirror hosts; LeetCode problem URLs through the app's `normalizeUrl`; posts keyed by `(domain, native id)` where recognisable (Reddit `comments/<id>`, Blind `post/<slug>`, 1p3a `thread-<id>`).
- Text: Unicode NFKC, collapse whitespace, strip markdown/HTML, lowercase copy for matching (the original is kept).
- Language detection (cheap script/character-class check: CJK ratio) -> `zh` routes to LLM extraction (section 7.3); English-only embeddings are not used on Chinese text.
- Company: match against `normalizers.ts` known companies and aliases (e.g. "AMZN", "Amazon SDE", "亚麻" -> Amazon). Unknown company stays empty, not guessed.
- Date: explicit date patterns, "in Nov 2026", "last week" (relative to `postedAt`/`capturedAt`); precision recorded; never invented.
- Report-level dedupe: exact `excerptHash`, then simhash near-duplicate within the same company and +-14 days.

### 6.3 Segment and extract questions (the hardest step, so measured separately)

A post can contain several rounds and questions, plus non-question text. Order of attempts, cheapest first:

0. **Capture-time suggestion and human confirmation (no LLM).** When Rohan pastes or clips a post in the app, the same rule-based extractor (steps 1 to 3 below) runs *in the browser* against a small prebuilt catalogue index (about 3,500 titles plus aliases, a few hundred KB, shipped as a feed file). It pre-fills suggested questions as chips; Rohan confirms, removes, or types a name into a typeahead over the catalogue, and writes his own variation note in his own words. Rohan already read the post, so confirming takes seconds, and the result is the most accurate label in the whole pipeline. Mentions confirmed this way arrive with `method: 'human'` and skip steps 1 to 4 in the Action. Bulk imports and unattended posts (X, HN, Dev.to) still go through steps 1 to 4.

1. **Explicit LeetCode references**: `leetcode.com/problems/<slug>`, "LC 146", "LeetCode #146", "lc146", "力扣 146", "leetcode 146". Resolved against the catalogue by slug/number, confidence 1.0. No further work.
2. **Title/alias hits**: an Aho-Corasick (or trie) scan of the post for catalogue titles and aliases (about 3,500 titles plus curated aliases), with word-boundary and length guards (titles like "Subsets", "Coin Change" need an extra context rule: must appear within a quoted/capitalised span or after cue words like "asked", "question was", "problem:", "implement").
3. **Question-shaped sentences**: split by round headers ("Round 1", "OA", "Phone screen", "第一轮"), bullet/numbered items, then keep sentences matching imperative/interrogative patterns ("Given...", "Design...", "Implement...", "Write a function...", "Find the...", "How would you...") with a small rule-based scorer. Output spans become *mentions* with `mentionText`.
4. **LLM extraction (rare)**: only for posts where steps 1 to 3 found nothing or found low-scoring fragments *and* a cheap gate says "this looks like an interview report" (company hit + at least 2 cue words from a short list: asked, round, interview, onsite, OA, follow-up, 面试, 一轮...), or for any `zh` post. Batched, cached, grounded (section 8).

Grounding check for every LLM-extracted mention: the returned `evidenceQuote` must appear in the excerpt (normalised substring, or fuzzy ratio >= 0.9). Otherwise the mention is dropped. This blocks hallucinated questions and limits prompt-injection impact.

### 6.4 Catalogue

- Built from the Tier A CSV dumps: union of all problems across companies gives title, slug, difficulty, topics, acceptance (about the whole LeetCode set that has any company tag). No LeetCode scraping.
- `gloss`: a one-or-two sentence description in our own words, generated once per problem by Haiku 5.5 through the Batch API, only for problems that need it (appear in a report or have a nonzero 30-day tag count), cached forever, versioned, and spot-checked (first 100 reviewed by hand, error rate recorded). Reason: reports often describe the problem without naming it, and a title-only catalogue gives embeddings nothing to match against.
- `aliases.yml`: curated seeds ("lru cache" -> `lru-cache`, "median of two sorted arrays", "meeting rooms ii", ...), plus aliases promoted automatically when a human decision confirms a mention-to-question link twice.

### 6.5 Match (decision cascade, section 7 has the details)

### 6.6 Cluster non-LeetCode questions and register variations

Questions with no catalogue entry (Hack2Hire-style "Implement itoa()", "Reversi move simulation", project-style coding) are clustered incrementally against existing non-LC canonical questions, then re-clustered offline monthly (section 7.5).

### 6.7 Aggregate and publish

Counts and windows computed from reports + assignments; shards sized under 900 KB; manifest lists each shard's blob SHA; the run writes `stats.json`; the commit to `feed-dist` is skipped when the manifest is unchanged (idempotent).

---

## 7. Dedupe and variation detection (the accuracy core)

### 7.1 Principles

1. **Decide cheaply and deterministically first**, spend compute only on the unresolved remainder.
2. **Asymmetric error costs.** A false merge silently corrupts a count and attaches a wrong variation; a false split leaves two rows that a human or the monthly recluster can merge. So the auto-merge gate is tuned for precision (target at least 0.98, lower confidence bound at least 0.95 on the gold set), and recall is recovered by the review queue and recluster.
3. **Never merge two *distinct catalogue problems*.** LeetCode has many near-twins (Subsets / Subsets II, Coin Change / Coin Change II, Word Ladder / II, Combination Sum I to IV, Best Time to Buy and Sell Stock I to IV). If a mention matches two catalogue entries closely, it is assigned to the better one only when the margin is clear; otherwise it goes to review.
4. **Variation is a relation, not a merge of different problems.** A variation is the same underlying problem with a changed constraint or follow-up and is attached to its base question. Different catalogue problems stay separate rows, optionally linked as "related".

### 7.2 Match cascade for one mention

| Level | Method | Decides when | Cost |
| --- | --- | --- | --- |
| L0 | Exact: LC URL/slug/number from the post | always accept (score 1.0) | none |
| L1 | Normalised title equals catalogue title or alias | accept 0.97 if the alias is unambiguous | none |
| L2 | Candidate generation: char 3-5-gram TF-IDF / MinHash over title+gloss+aliases; plus embedding top-k (k = 8) with bge-small over the catalogue and existing non-LC questions | produces candidates only | local CPU |
| L3 | Feature vector per (mention, candidate): embedding cosine, title-only cosine, token Jaccard, char-gram Jaccard, rapidfuzz token-set ratio, numeric-token and roman-numeral/suffix mismatch ("ii", "2"), guard-word mismatch (min/max, first/last, with/without duplicates, sorted/unsorted, in-place, k, circular), length ratio, same-company prior, shared topic tags. A small logistic regression (or gradient-boosted stump set) trained on the gold pairs outputs a *calibrated* probability. | accept if p >= tau_hi **and** margin (top1 - top2) >= delta; reject if p <= tau_lo; otherwise L4 | local CPU |
| L4 | Cross-encoder reranker (small, local) over the top-3 in the grey zone | accept/reject using the same calibrated gate | local CPU |
| L5 | LLM pair judge (Haiku 5.5, batched, structured output, position-swapped, cached by pair hash) | only for pairs still in the grey zone, under a monthly budget | tokens |
| L6 | Human review queue | everything L5 is unsure about, budget exhausted, or margin too small | Rohan's time |

`tau_hi`, `tau_lo`, `delta` are *placeholders to be calibrated* on the gold set in Phase 0/1 (target: auto-resolve at least 80% of mentions with at most 1% wrong merges). They are stored in `config/thresholds.json` with the eval run that produced them, so threshold changes are reviewable PRs.

### 7.3 Variation vs same wording vs different problem

Given the accepted base question Q and a mention text M:

- `sim = calibrated similarity(M, Q.gloss/title)`.
- If `sim` is very high and no delta cues -> `relation = 'same'` (a rewording). Stored as a wording under Q, no delta computed (avoids noisy diffs on paraphrases).
- Else compute the **delta** cheaply: sentence-level diff of normalised M against the canonical wording (for non-LC Q, the first statement), plus **cue detection**: regexes for follow-up phrases ("follow up", "what if", "now do it", "without extra space", "in O(1)", "constant space", "streaming", "online", "k is large", "sorted", "duplicates", "thread-safe", "concurrent", "distributed", "TTL", "at most k", "return all", "count instead of") mapped to `deltaTags`. If cues or a localised diff exist -> `relation = 'variation'`, `deltaTags` and a highlighted diff as `deltaText`.
- A one-line LLM summary of the delta is generated **only** for variations that are new to Q *and* where cue detection found nothing, subject to the budget. Otherwise the diff is shown as is.
- If the mention matches a *different* catalogue entry better than Q, it is not a variation of Q; it is assigned to that entry.

### 7.4 Non-LeetCode questions

No gloss exists, so the first mention becomes the canonical wording. Later mentions are compared to existing non-LC canonical questions with the same pipeline (L2 to L5) restricted to the same company first, then globally. New canonical questions are created when nothing clears the gate. IDs are `x:<hash of first report id>` and stable forever.

### 7.5 Drift control

Incremental clustering depends on arrival order. A monthly job re-clusters all non-LC questions offline (agglomerative, complete linkage at the calibrated threshold), maps the new clusters to existing ids by maximum report overlap, and writes proposed merges/splits as *review items*, not as automatic changes. Applied merges set `mergedInto` and add to `redirects.json`; the app re-keys progress for redirected ids (section 11).

### 7.6 Counting hazards handled

- Cross-posts and repost chains (report-level dedupe, 6.2).
- The same candidate posting on several sites (collapsed only on near-identical text, otherwise counted and the confidence badge shows independent sources).
- Dataset rows (Tier A) are never counted as reports.
- A mention that is rejected as "not a question" is remembered (`questionId: null`) so it is not reprocessed or re-LLM'd.

---

## 8. LLM usage policy (budget-first)

**Rule: LLM is a fallback with a budget, never in the hot path. Default profile: LLM off** (see 9.1). Everything in this section applies only when the LLM profile is switched on; with it off, the same cases go to the human capture/review path.

| Use | When | Model | Mechanics |
| --- | --- | --- | --- |
| Extraction from free text / Chinese | Cheap extractors (6.3 steps 1-3) found nothing, post passes the "interview report" gate, or `lang = zh` | Haiku 5.5 | One report per request or up to 5 short reports per request; JSON-schema structured output (`output_config.format`) with `{questions:[{text, evidenceQuote, company?, round?, askedDate?}]}`; max 8 questions; Chinese posts translated into English question text in the same call |
| Pair judging | Calibrated gate in the grey zone after rerank | Haiku 5.5 | Up to 10 pairs per request; each pair judged in both orders; output `{label: same|variation|different|unsure, reason<=25 words}`; `unsure` -> human queue |
| Catalogue gloss | Once per problem, lazily | Haiku 5.5 via Batch API | 50% discount; cached forever |
| Delta one-liner | New variation with no cue tags | Haiku 5.5 | at most 1 sentence |
| Escalation | Review items Rohan asks the app to "ask a stronger model" about | Sonnet 5.5 | manual button only |

Mechanics that keep tokens low:

- **Content-hash cache** (`state/llm-cache.jsonl`): key = prompt version + input hash. Reruns and replays cost zero.
- **Batch API** for anything not interactive (50% discount, results arrive asynchronously; the nightly job submits and the next run collects) and **prompt caching** for the fixed instruction prefix (verify `usage.cache_read_input_tokens` is nonzero; if the prefix is below the model's minimum cacheable length it silently will not cache, which at these volumes is acceptable).
- **Short inputs**: only the relevant excerpt (cap 1,200 chars) and top-3 candidate glosses, never whole threads.
- **Hard budget** (`state/budget.json`): monthly cap on calls, tokens and dollars (default $3) plus a per-run cap; exceeding it makes the pipeline route to the human queue instead. A kill switch (`LLM_ENABLED=false`) turns it all off; the pipeline then still works (just a longer review queue).
- **Safety**: scraped/captured text is untrusted data. Prompts wrap it in delimiters and say to ignore instructions inside it; the model has no tools; outputs are schema-validated and grounded (6.3); an injected "instruction" can at worst produce a wrong label that the gate or the review queue catches. The API key is an Actions secret and never appears in the feed, logs or the app.
- Do not send temperature/top_p to Haiku 5.5 (non-default values are rejected); set effort low and verify quality on the gold set before relying on it. Check the API reference again when building because model parameters have been changing quickly.

---

## 9. Cost estimate

Assumptions (adjust after Phase 1 measures real volume): 300 reports/month reach the LLM extraction gate (generous; real inbox volume is likely 20 to 100), 200 grey-zone pairs/month, 3,000 glosses once, 100 escalations/month.

| Item | Tokens | Price basis | Monthly cost |
| --- | --- | --- | --- |
| Extraction | 300 x (1,500 in + 250 out) = 450k in, 75k out | Haiku 5.5 $0.10 / $0.50 per MTok | about $0.08 (half if batched) |
| Pair judging | 200 x (700 in + 80 out) = 140k in, 16k out | same | about $0.02 |
| Glosses (one time) | 3,000 x (150 in + 60 out) = 450k in, 180k out | same, batched | about $0.07 one-off |
| Escalation | 100 x (1,500 in + 200 out) = 150k in, 20k out | Sonnet 5.5 $2 / $10 | about $0.50 |
| Embeddings, reranker, clustering | local CPU | none | $0 |
| GitHub Actions | 3 to 6 min per run; nightly + inbox pushes + weekly + monthly | free-tier minutes (verify quota) | $0 expected |
| X API (optional) | 1,000 posts | $0.005 per post | $5 if enabled, capped |

Total expected: **well under $1 per month for the LLM**, capped at $3 by the budget guard, plus an optional capped X spend. Even 10x the assumed volume stays about $10. The LLM is not the main risk to this project; accuracy and source access are. The design still minimises calls because that was the requirement and because every avoided call is also one fewer failure mode.

Build-time cost (the other kind of token spend): phases are sized so each can be built and tested in one focused session, test-first on pure functions, avoiding repeated full-suite runs.

### 9.1 Cost today, cost profiles, and further savings

**Cost today: $0.** Nothing is built or running; this PR only adds documents.

Three profiles, chosen by config (`config/profile.json`), switchable any time because the file formats do not change:

| Profile | LLM | Paid APIs | Monthly cost | What you lose |
| --- | --- | --- | --- | --- |
| **Z (default, recommended)** | Off | None | **$0** (free Actions minutes; verify quota) | No automatic extraction from unattended free-text posts or Chinese posts (they wait in the review queue until you confirm). No catalogue glosses, so matching of *descriptive-only* mentions relies on title, aliases, topics and embeddings of the mention. Most of this is recovered because capture-time confirmation (6.3 step 0) puts a human on every clipped post. |
| L | Haiku 5.5 fallback behind the budget guard | None | about $0.1 to $1, hard cap $3 | Nothing; adds auto extraction, pair judging, glosses. |
| L+X | As L | X API, capped | + up to $5 | Adds unattended X posts (low yield). |

Further savings, in order of value:

1. **Human at capture time instead of LLM extraction** (6.3 step 0): removes the largest LLM use and raises accuracy.
2. **Tier A rows need no matching at all**: dataset rows already carry LeetCode links, so they resolve by slug (L0).
3. **Process only what changed**: content-hash skips, idempotent outputs, conditional HTTP requests, and no run when `inbox/` and the datasets are unchanged. Typical run: under a minute of CPU.
4. **Cache everything**: embeddings by text hash, LLM answers by prompt+input hash, pair decisions by pair hash; the review queue never asks the same question twice because decisions become aliases.
5. **Batch and discount when the LLM is on**: Batch API (50% off), prompt caching for the fixed instructions, short inputs (excerpt + top-3 candidates only).
6. **Local models only**: bge-small embeddings on CPU cost nothing; no paid embedding API.
7. **Cheapest viable paid model first**: Haiku 5.5, with Sonnet 5.5 only on demand from the review UI.
8. **Free LLM tiers are not a good default**: GitHub Models is retired and the Gemini free tier sends content to Google for training and human review (2.5).

---

## 10. Scheduling and operations

| Trigger | Job | Notes |
| --- | --- | --- |
| `push` to `inbox/**` or `state/decisions*` | process + publish (about 2 min) | Fast feedback after capture/review. Concurrency group `pipeline` so runs serialise. |
| Nightly cron (off-peak minute, e.g. `17 3 * * *`) | adapters (X/HN/GitHub if enabled), process, publish, collect finished batch results | Cron is best-effort and can be delayed. |
| Weekly cron | Tier A dataset snapshot + diff, catalogue refresh, stats | |
| Monthly cron | recluster non-LC questions, eval report vs gold set, drift audit sample, budget rollover | Produces a PR/issue with proposed merges and metrics. |
| `workflow_dispatch` | any of the above, with `dry_run` | |

Operational rules:

- **Idempotent and deterministic**: sorted keys, rounded floats, no timestamps in derived files except `manifest.generatedAt`; a no-change run commits nothing.
- **Concurrency**: one writer lane; pipeline commits use `git pull --rebase` retry (max 3) and unique filenames for inbox/decision files, so the app's contents-API writes and the Action's commits cannot conflict on content.
- **Failure reporting**: a single, reused GitHub issue "Feed pipeline failing" is opened/updated after repeated failures (the owner gets the email); `stats.json` shows adapter health in the app's Settings.
- **Keepalive**: bot commits keep a private repo "active"; if Option B is chosen, add a monthly keepalive commit because public repos' scheduled workflows are auto-disabled after 60 days without repository activity (reported in GitHub docs/community threads).
- **Pinned code**: the data repo workflow checks out the pipeline at a version tag, so a bad push to the app repo cannot break the nightly run; upgrading is a deliberate bump.
- **Backups**: the data repo is git; additionally the monthly job uploads a tarball of `state/` and `reports/` as a workflow artifact (retention 90 days).

---

## 11. App integration (fits the existing architecture)

### 11.1 Reading the feed (API budget, AGENTS rule 9)

- On app load and on focus (at least 10 minutes apart), one conditional `GET` for `manifest.json` on `feed-dist` (ETag; unchanged returns 304, free). If the manifest changed, fetch only the shards whose blob SHA changed. A user with no feed repo configured makes zero requests.
- Auth: the same fine-grained token the sync feature already stores (own `localStorage` key, never in state/exports/logs, AGENTS rule 6). Add the feed repo to the token's repositories.
- Cache: parsed feed in IndexedDB (not `localStorage`; the 5 MB limit is already a known limitation) with the manifest ETag. Offline use shows the last cache.
- The feed is **not** part of the sync bundle; it is re-downloaded on each device.

### 11.2 New screens (tokens only, all four themes, custom `Select`)

- **`#/reported` "Reported" screen** (new nav item next to Companies). Reuses `ListSheet` through a virtual list `feed:<scope>` (like `company-all:<slug>`), so sorting, filters, memoised rows, status tracking and the details drawer come for free:
  - Controls: window chips (30d / 90d / 1y / All), company `Select`, sort (Frequency default, Hot, Last reported, Independent sources, Name), difficulty/topic filters, text search.
  - `entries[questionId].frequency` = count in the selected window; `extra` carries `Reports`, `Sources`, `Variations`, `Last reported`, `Tag count`. The virtual list has no `source` object, so it does not sync as a reference (AGENTS rule 7).
  - Details drawer gets a "Reports" section: variations with relation, delta tags, highlighted diff, and per-variation source links (domain, date, company, round) that open the original post in a new tab.
  - Banner: "Based on N reports from M sources, updated <time>. Counts are reports, not times asked."
- **Add report panel** (also reachable from a bookmarklet link `#/reported/add?u=<url>&t=<selected text>`; long text goes through the clipboard instead of the URL): URL, pasted text, company, round, interview date, my note -> writes one `inbox/<uuid>.json` through the contents API. Works offline by queueing locally.
- **Review queue `#/reported/review`**: cards with the mention, the candidate question(s), scores and the diff; buttons Same question / Variation of it / Different question / Not a question / Skip; keyboard shortcuts; each choice appends a decision file. These decisions also grow the gold set (active learning).
- **Settings section "Interview feed"**: repo, status, last update, LLM budget used, adapter health (from `stats.json`), button "Export Reported list to Google Sheet" (Phase 3, reuses `sheetsSync.ts`).

### 11.3 Mapping to the existing data model (rules 1, 2, 5)

- LeetCode questions map to the app's existing `Question` through `appId` = the LeetCode slug, which is exactly `canonicalQuestionId`, so progress ticked in any Amazon list or the Reported view is shared (rule 1) and every progress change goes through `update()` with `touchProgress` (rules 2 and 3).
- Non-LeetCode questions get `appId = x-<hash>`. When a user first tracks one, a `Question` is created (title, `companies`, no platform link). Because such questions are not recreated by any GitHub list, the existing sync bundle already carries "questions that no GitHub list will recreate".
- **Redirects**: on feed load, any tracked `appId` found in `redirects.json` is re-keyed to its target in one `update()` call (progress merged by newest `updatedAt`), so merging two feed questions never orphans progress.
- Add `Platform`-neutral link support for non-LeetCode questions only if needed (a `links` entry cannot hold a non-platform URL today); v1 shows the source links in the drawer instead.

### 11.4 Local and Pages use

Identical: static app, GitHub contents API with CORS, token in the browser. The pipeline never runs in the browser. Local developers can run `npm run pipeline -- process --fixtures` against bundled synthetic fixtures with no network.

---

## 12. Storage and size

| Item | Estimate |
| --- | --- |
| Catalogue (about 3,500 problems incl. gloss) | about 1.5 MB JSON |
| Reports | about 1 KB per report; 20,000 reports about 20 MB over years (monthly JSONL shards) |
| Embedding cache | 384-dim int8 about 0.4 KB per text; 25k texts about 10 MB; kept in the Actions cache keyed by model revision, recomputed if evicted (not committed) |
| Published shards | a few hundred KB to low MB; split by company over 900 KB |
| App cache (IndexedDB) | same as shards |

---

## 13. Failure modes and mitigations

| Failure | Impact | Mitigation |
| --- | --- | --- |
| A dataset repo changes its CSV header, moves files or disappears | Tier A stops updating | Reuse `parseListText` header synonyms; contract tests with fixtures from `importers.test.ts`; adapter health in `stats.json`; stale-data badge; the second dataset (snehasishroy) is a fallback. |
| Source ToS or access changes (Reddit API closing, RSS ended) | Optional adapters die | Tier B does not depend on any API; each adapter has `tosReviewedAt`; circuit breaker disables an adapter after repeated 403/429. |
| Wrong merge | Corrupted frequency and variation list | Precision-tuned gate, margin rule, guard words, weekly sample audit of auto-merges in the review UI, every assignment keeps method/score/version, decisions reversible (split), counts recomputed not incremented. |
| Missed merge (duplicate rows) | Counts split across rows | Review queue, monthly recluster proposals, alias promotion. |
| LLM hallucinated question | Phantom entries | Grounding check against the excerpt; schema validation; cap per post; unsure -> human. |
| Prompt injection in captured text | Mislabelled data | No tools, delimiters, schema, grounding; low blast radius. |
| LLM cost runaway | Bill | Hard budget guard + kill switch + per-run cap + cache. |
| Embedding model revision changes | Silent score shift | Pin model revision; store `modelId` on assignments; changes need an eval gate and a full recompute PR. |
| Chinese or mixed-language posts mismatch an English model | Missed matches | Route `zh` to LLM extraction with English output; revisit a multilingual model only if volume justifies. |
| Cold start (little data) | Feed looks empty | Tier A baseline fills the list immediately; bulk "paste many links" capture for backfill; show tag counts and low-n confidence honestly. |
| Relative or missing dates | Wrong windows | `precision` field; never invent dates; unknown dates fall back to `postedAt`/`capturedAt` and are flagged. |
| GitHub rate limits or conflicts | Failed pushes/reads | Conditional requests, backoff reused from `sync.ts`, unique filenames, rebase-retry in Actions. |
| Scheduled workflow silently disabled/delayed | Stale feed | Stale banner from `manifest.generatedAt`; dispatch button; keepalive. |
| Leaking third-party text | Legal/privacy | Private repo, excerpts <= 1,200 chars, no usernames; published output has links and our own paraphrases/diffs, not bodies. |
| Merged-away ids orphan progress | Lost progress | `redirects.json` applied on load. |
| localStorage pressure | Save failures | Feed in IndexedDB, not in app state. |

---

## 14. Evaluation: how we know it works

### 14.1 Gold data

- **Mentions set** (extraction + matching): start with 120 mentions from real captures (about 2 to 3 hours of labelling), grow to about 250 via the review queue as a by-product. Stratified: explicit LeetCode references, descriptive-only, non-LeetCode, negatives (not a question), Chinese. **Split by post, and by time, not by pair**, to avoid leakage; keep a frozen test split that is never used for threshold tuning.
- **Catalogue-derived pairs** (free labels, no LLM): negatives = sibling problems (same topic family, "II/III", shared title tokens); positives = alias table pairs. Hard-negative coverage is the point; this set stresses the over-merge failure mode.
- **Synthetic paraphrases** (one-off Haiku batch, about 150 problems x 3 rewordings, about $0.05): sanity check only, because LLM paraphrases are cleaner than real posts. Not used for final calibration.
- Gold data may contain third-party excerpts, so it lives in the private data repo (`eval/gold/`), while the code repo has only hand-written synthetic fixtures.

### 14.2 Metrics and targets

| Metric | Definition | Target (initial) |
| --- | --- | --- |
| Auto-merge precision | correct auto assignments / all auto assignments, with Wilson 95% interval | >= 0.98 point estimate, lower bound >= 0.95 once n >= 150 |
| Wrong-merge rate | wrong auto merges per 100 auto merges | <= 1 |
| Recall of true matches | true matches found / true matches (auto + queue) | >= 0.90 overall |
| Auto-resolution rate | mentions resolved without human | >= 80% by Phase 2 |
| Extraction recall / precision | gold questions found; extracted spans that are real questions | >= 0.85 on explicit-LC posts, >= 0.70 on free text (first target; improve with data) |
| Cluster quality (non-LC) | B-cubed F1 / adjusted Rand vs gold clusters | report, then set a target after the first labelled month |
| Variation vs same labelling | accuracy on labelled mentions | report; relation labels are the least certain part |
| Frequency error | Spearman rank correlation and top-20 overlap vs hand-counted gold for 2 to 3 companies | >= 0.9 / >= 0.8 |
| LLM efficiency | LLM calls per 100 reports, tokens per month | <= 10 calls / 100 reports |
| Latency/cost | run minutes, $ | <= 6 min per run, <= $3 per month |

### 14.3 How it runs

- `pipeline eval` runs on every PR touching `pipeline/` (against synthetic fixtures in CI) and monthly against the private gold set in the data repo, writing `eval-report.md` with per-class errors, the threshold sweep (precision/recall curves), confusion pairs and the Wilson intervals. A PR that drops precision below target fails.
- Weekly drift audit: 20 random auto-merges surfaced in the review UI for a spot check; error rate trend tracked in `stats.json`.
- Every LLM prompt change is a versioned prompt id with a before/after eval; cached outputs are keyed by prompt version.
- Judge reliability: the LLM pair judge is itself scored against the gold pairs before it is trusted, and judged in both orders to catch position bias.

---

## 15. Security, legal, privacy

- **Terms of service.** Automated collection is limited to sources whose terms allow it (GitHub datasets, official APIs). Tier B is user-initiated: Rohan reads the page in his own session and saves his own notes, links and a short excerpt; no bot touches the site. Tier C adapters (Hack2Hire, Blind, 1point3acres, LeetCode Discuss, LinkedIn, Reddit scraping) ship disabled. Enabling one is Rohan's decision and breaches that site's terms (Hack2Hire, Blind, LeetCode and LinkedIn terms quoted above); possible consequences are account bans and legal letters, and for LinkedIn a precedent for breach-of-contract claims. This plan does not recommend it. A polite email asking for an export or a partnership is free and worth sending.
- **Copyright and republishing.** Question wording is mostly facts and short phrases, but forum posts are still the authors' work. The private repo holds capped excerpts for processing; anything shown in a public page (none by default) would be links, counts, and our own paraphrases/diffs. The Hack2Hire and LeetCode terms also say their content is theirs; the catalogue glosses are written in our own words, not copied.
- **Personal data.** No usernames, emails or profile links are stored. A "redact" command removes a report by id and its derived effects on the next run.
- **Secrets.** `ANTHROPIC_API_KEY` and the X bearer token are Actions secrets; workflow `permissions` minimal; no secrets in the feed, artifacts or logs; the browser token stays under its own `localStorage` key (AGENTS rule 6) and is never put in a URL (the bookmarklet passes text through the clipboard or the URL hash only).
- **Dependencies.** Pin Node, ONNX runtime and model revisions; model weights downloaded from a pinned revision and cached.

---

## 16. Build plan (phases, deliverables, acceptance)

Each phase is shippable on its own and ends with tests green (`npm test`, `npm run lint`, `npm run build`; the pipeline has its own `npm run pipeline:test`).

### Phase 0: spike and gold seed (about 1 to 2 days)

> **Status 2026-12-10:** Phase 0 measurements are done except the 120 gold mentions (need Rohan's clips). Node passes (bge-small: 239 texts/s on 2 cores against a bar of 20), so the pipeline stays TypeScript; embeddings alone over-merge siblings (12% of sibling pairs even at cosine 0.98), so they remain candidate generators only; granite-small is dropped. Results and plan changes: [phase-0-spike-results.md](phase-0-spike-results.md).

- Load bge-small (and granite-small) with `onnxruntime-node` / transformers.js in Node 22; measure throughput and memory on a 2-vCPU runner; confirm at least about 20 short texts/second. **If the Node route fails, switch the pipeline to Python (`fastembed`, `rapidfuzz`) and keep the TypeScript app untouched**; the file formats are the contract, so this is a contained decision.
- Build the catalogue from the Tier A CSVs; generate the sibling-problem hard-negative set; measure raw embedding over-merge rate (this number justifies the guard rules and the classifier).
- Label the first 120 mentions. Output: `docs/` note with measured numbers, and a go/no-go on Node vs Python.

### Phase 1: no-LLM MVP

- `pipeline/` scaffold, adapters `gh-leetcode-*` and `inbox`, normalize, L0 to L4, aggregate, publish to `feed-dist`, workflows (push/nightly/weekly), `stats.json`, issue-on-failure.
- App: feed reader (manifest + shards, IndexedDB), `#/reported` using `ListSheet`, Add report panel, bookmarklet, Review queue (reads `review-queue.json`, writes decisions), Settings section.
- Tests: normalisation and URL canonicalisation, extraction regexes, cascade decisions with hard-negative fixtures, determinism (run twice, byte-identical), app feed parsing/ETag logic, redirects re-keying, API-budget test (idle reload = 1 conditional request).
- Acceptance: a captured Amazon report with an explicit LC link appears under the right question in under 5 minutes; sorting by 30/90/365-day frequency works; wrong-merge rate on the hard-negative set is 0 at the chosen threshold; idle sync cost is one 304.

### Phase 2: LLM fallback, Chinese, deltas

- LLM client with budget ledger, cache, batch collection, prompts as versioned files with schemas; extraction and pair judge; catalogue glosses; `zh` handling; delta tags and diff; "ask a stronger model" button for review items.
- Acceptance: LLM calls per 100 reports <= 10; grounding rejects a planted hallucination in tests; budget guard stops calls at the cap in tests; judge scored against gold pairs.

### Phase 3: optional sources and polish

- `x`, `hn`, `github-search` adapters (off by default, budget caps); Google Sheets export button; monthly eval report and recluster proposals; weekly audit UI.

### Phase 4: hardening

- Failure drills (kill the model cache, corrupt a shard, rate-limit an adapter), larger gold set, threshold re-calibration, docs update in `docs/project-context.md` (site map, data model, API budget) and `AGENTS.md` rules for the feed.

### Documentation and rules to add when building

- `docs/project-context.md`: new route, source map entries, feed data model, API budget for the feed.
- `AGENTS.md`: "feed counts are derived, never edited in the app", "do not store feed bodies in app state", "pipeline output must be deterministic".

---

## 17. Open decisions for Rohan (recommended option first)

1. **Source policy. DECIDED (2026-12-09, Rohan; 2026-12-10 update): Tier A + Tier B only, Tier C stays off. The optional export emails to Hack2Hire and 1point3acres are dropped (Rohan, 2026-12-10).** Not chosen: also build a personal-use fetcher for one or two sites despite their terms (not recommended; reasons in section 15). The export email is optional and can be dropped; nothing in the build depends on a reply.
2. **Pipeline language.** **DECIDED by the Phase 0 spike (2026-12-10): TypeScript in this repo on Node 22.** bge-small via transformers.js ran 239 texts/s on 2 cores (bar was 20); Python fallback not needed. Alternative not taken: Python for the pipeline only.
3. **Data repo and workflow location.** **Recommended: private repo `dsa-interview-feed`, workflow inside it (Option A).** Alternative: workflow in this public repo with a PAT.
4. **Optional paid or low-yield sources (X, HN, GitHub search).** **Recommended: leave off until the capture flow has produced data**, then enable X with a $5/month cap if yield justifies it.
5. **Reddit historical backfill.** **Recommended: skip for now**; revisit only if a legitimate archive is still available and licensed for this use.
6. **Review burden.** The review queue is how accuracy is protected. Rohan should expect a few minutes a week early on. If that is too much, the fallback is to raise the review threshold (fewer auto merges, more duplicates in the list), not to lower it.
7. **Page clipper.** A clip button that reads the page you are looking at (for example a Hack2Hire or HelloInterview company page with its counts) and fills the capture form automatically would save the most typing, because one click captures a whole page of aggregated counts. It is user-initiated, but it still copies content those sites' terms say may not be copied or scraped, so it is **grey, not clean**. **Recommended: ship only the paste-and-confirm form and the generic text clipper in v1**; add per-site page parsers later only if you decide the risk is acceptable for private, personal use.
8. **LLM profile.** **Recommended: start on profile Z (no LLM, $0)** and switch to L only if the review queue gets tedious. Alternative: start on L from day one for roughly $0.1 to $1 a month.

---

## 18. Review findings and fixes

The plan was reviewed twice after the first full draft, once as an AI/ML engineer and once as a software engineer building it for many users. Each item below was a real weakness in the first draft and has been fixed in the sections referenced.

### 18.1 AI/ML engineer pass

| # | Weakness found in draft 1 | Why it matters | Fix (section) |
| --- | --- | --- | --- |
| A1 | Matching used embedding similarity on question text against catalogue *titles only*. | Reports often describe a problem without naming it; a title gives the embedding almost nothing, and the catalogue has no statements (we must not scrape LeetCode). | Own-words `gloss` per problem, generated once, cached and spot-checked (6.4). |
| A2 | A single cosine threshold. | Embeddings put "Subsets" and "Subsets II", "Coin Change" and "Coin Change II" very close; auto-merging them corrupts counts. | Hard-negative set from sibling problems, feature-based calibrated classifier, guard words/suffix rules, margin over runner-up, "never merge distinct catalogue problems" (7.1 to 7.2, 14.1). |
| A3 | Thresholds were "tuned" by intuition; no uncertainty on small eval sets. | With a few hundred labels, a 98% claim can be noise. | Calibrated probabilities, thresholds as versioned config tied to an eval run, Wilson intervals, frozen test split (7.2, 14). |
| A4 | Extraction was treated as a detail; the hard part is segmenting multi-round posts and finding questions that are not named. | Matching accuracy is capped by extraction recall. | Own stage with cheap-first ladder, separate metrics, round-header segmentation, LLM fallback only behind a gate (6.3, 14.2). |
| A5 | LLM outputs trusted as given. | Hallucinated questions and prompt injection from captured text. | Evidence-quote grounding check, schema output, no tools, delimiters, per-post cap, human queue for `unsure` (6.3, 8). |
| A6 | The LLM judge was assumed accurate. | Judges have position bias and their own error rate. | Judge both orders; score the judge on gold pairs before enabling; `unsure` routes to humans (8, 14.3). |
| A7 | Variation vs paraphrase boundary was vague; diffs of paraphrases are noisy. | Wrong "what changed" text erodes trust. | Three-way relation (`same`/`variation`/different problem), delta only when similarity is in the variation band, cue-phrase tags, diff otherwise, LLM summary only for new cue-less variations (7.3). |
| A8 | Frequency conflated report counts with LeetCode tag counts and did not handle cross-posts. | Double counting and mixed semantics. | Separate columns, report-level independent-report collapse, independent-sources count and confidence badge, stated biases (5, 7.6). |
| A9 | English-only embedding model assumed; 1point3acres is Chinese. | Silent misses on a key named source. | Language routing; `zh` goes to LLM extraction with English output; multilingual model deferred until justified (6.2, 6.3, 13). |
| A10 | Incremental clustering is order-dependent and drifts. | Inconsistent non-LeetCode groups. | Monthly offline recluster that proposes merges/splits as review items with stable-ID mapping (7.5). |
| A11 | Gold set plan implied hundreds of hand labels up front and risked leakage. | Unrealistic labelling load; inflated metrics. | Staged gold set (120 then grow via review queue), free catalogue-derived pairs, split by post/time, synthetic paraphrases used only for sanity checks (14.1). |
| A12 | Cold start and low-n counts not addressed. | The feed would look empty or overconfident. | Tier A baseline, bulk capture for backfill, confidence badge and honest banner (0, 5, 13). |

### 18.2 Software engineer pass

| # | Weakness found in draft 1 | Why it matters | Fix (section) |
| --- | --- | --- | --- |
| S1 | Frequency "counter" was a mutable field updated on each match. | Reruns, retries and deletions double count; no reproducibility. | Counts derived from immutable reports + assignments on every run; deterministic outputs (4.2, 5, 10). |
| S2 | Data and published output were in one branch and one repo history. | Repo bloat from regenerated files; app would read a moving target. | Source of truth on `main`, published files on an orphan `feed-dist` branch force-pushed per run, manifest with shard SHAs (3.1, 4.3). |
| S3 | App writes (captures) and Action commits could conflict. | Failed pushes, lost captures. | One new file per capture/decision, concurrency group, rebase-retry, no shared file edited by both (6.1, 10). |
| S4 | Merging two feed questions could orphan a user's progress. | Violates "progress is per question" expectations and loses data. | Stable ids, `mergedInto` + `redirects.json`, re-key on load with newest-`updatedAt` merge (7.5, 11.3). |
| S5 | Feed stored in app state/localStorage. | 5 MB limit already flagged; AGENTS rule 4 on cost; sync bundle bloat. | IndexedDB cache, virtual `feed:` list like `company-all:`, not synced, only tracked questions enter state (11). |
| S6 | Feed reading could add API calls per focus/shard. | Violates the GitHub API budget rule. | Manifest-first conditional GET (304), only changed shards, 10-minute minimum interval, tested (11.1, 16 Phase 1). |
| S7 | Source adapters had no failure isolation or schema contracts. | One broken source fails the whole run or silently corrupts data. | Per-adapter fixtures and contract tests, health in `stats.json`, circuit breaker, issue on repeated failure (6.1, 13). |
| S8 | No versioning story for schemas, models or prompts. | Hard to reproduce results or migrate. | `schemaVersion`, `pipelineVersion`, `modelId` and prompt ids stored on outputs; pinned code tag in the workflow; tolerant reader in the app (4, 8, 10). |
| S9 | Gold data and fixtures could leak third-party text into a public repo. | Legal exposure. | Gold set in the private repo; code repo fixtures are hand-written (14.1, 15). |
| S10 | Secrets and permissions were implicit. | Key leakage, over-broad tokens. | Actions secrets, minimal `permissions`, separate repo token scope, no token in URLs (15). |
| S11 | Scheduled workflows are best-effort and can be disabled; no staleness signal. | Feed silently goes stale. | Stale banner from `generatedAt`, dispatch, keepalive, failure issue (10, 13). |
| S12 | Pipeline language choice assumed to work. | Node ONNX embedding could be slow or fragile. | **Resolved by the Phase 0 spike (2026-12-10): Node measured at 239 texts/s on 2 cores; only re-check on the real Actions runner.** Python fallback stays available behind the same file contract (16, 17). |
| S13 | No operational visibility. | Cannot see cost, queue growth or auto-resolution rate. | `stats.json` run report surfaced in Settings; weekly audit sample (6.7, 11.2, 14.3). |

### 18.3 Changes from the second research pass (budget-driven)

| # | Finding | Fix |
| --- | --- | --- |
| B1 | Draft 2 still put an LLM on the normal path for free-text posts. For a user with no LLM budget that is the wrong default. | Capture-time rule-based suggestion plus human confirmation (6.3 step 0); LLM off by default (profile Z, 9.1). |
| B2 | A "free LLM" fallback was assumed to exist. GitHub Models is retired (verified) and Gemini's free tier sends content to Google for training and human review (verified). | Removed GitHub Models from the options; free Gemini documented as a caveated, non-default choice (2.5). |
| B3 | The source list was missing HelloInterview, the richest recency+frequency display found. Its terms also forbid scraping. | Added to 2.5; same Tier B treatment. |
| B4 | Catalogue glosses assumed an LLM. | Glosses are optional (profile Z skips them); human confirmation covers descriptive mentions. |
| B5 | Page-level clipping was possible but not discussed as a terms question. | Listed as an explicit grey-area decision (17.7), off by default. |

### 18.4 What I could not verify (so you do not rely on it)

- Terms of GeeksforGeeks, Dev.to, Hashnode, InterviewSolver; whether Google Alerts still offers RSS; the quality and provenance of the `bigtech-interview-insights` repos; any measurement of local small-LLM speed.
- The Reddit shutdown dates and RSS end date come from third-party write-ups that cite Reddit admin posts; I could not open the primary posts. Re-check before depending on or abandoning any Reddit path.
- The 1point3acres terms of use, the Dev.to and GeeksforGeeks terms, and LeetCode's `robots.txt` were not read directly.
- The licences of the GitHub dataset repos: none were visible on the pages read; treat the data as facts-only with attribution, as the app already does.
- Hack2Hire's and Blind's anti-bot behaviour was not tested (deliberately).
- GitHub Actions free-minute quota for the account's plan should be confirmed in the billing page before choosing Option A vs B.
- All numeric thresholds, accuracy targets and cost volumes here are starting points to be replaced by Phase 0 and Phase 1 measurements.

---

## 19. Sources

- Hack2Hire: [question bank](https://www.hack2hire.com/question-bank), [example company page](https://www.hack2hire.com/question-bank/companies/hrt/coding-questions), [Terms of Service](https://www.hack2hire.com/legal/terms)
- 1point3acres: [interview question bank](https://www.1point3acres.com/interview), [sample report thread with gated body](https://www.1point3acres.com/bbs/thread-1196127-1-1.html)
- Blind: [Terms of Use](https://us.teamblind.com/setting/term)
- LeetCode: [Terms of Service](https://leetcode.com/terms/), [Discuss](https://leetcode.com/discuss/), [crawl notes (third party)](https://crawlbase.com/cookbook/leetcode)
- Datasets: [liquidslr](https://github.com/liquidslr/leetcode-company-wise-problems), [snehasishroy](https://github.com/snehasishroy/leetcode-companywise-interview-questions), [dr-o-ne](https://github.com/dr-o-ne/leetcode-company-problem-frequency), [leet-compass](https://github.com/dr-o-ne/leet-compass), [krishnadey30](https://github.com/krishnadey30/leetcode-questions-companywise), [xizhang20181005](https://github.com/xizhang20181005/Leetcode_company_frequency), [RelevantLeetcode post](https://www.reddit.com/r/leetcode/comments/1kq6vqw/created_relevantleetcode_a_website_that_displays/), [LeetCode Discuss structuring post](https://www.reddit.com/r/leetcode/comments/1ktbxyg/i_scraped_leetcode_discussion_tab_and_structured/)
- Reddit: [Data API Terms](https://redditinc.com/policies/data-api-terms), [migration timeline thread](https://www.reddit.com/r/redditdev/comments/1wubcvf/moving_data_api_apps_to_the_developer_platform/), third-party summaries ([redditapis.com](https://www.redditapis.com/blogs/reddit-data-api-october-31-cutoff-2026), [BigIdeasDB](https://bigideasdb.com/reddit-api-pricing), [RSS end](https://www.redditapis.com/blogs/reddit-rss-feeds-ending-november-13-2026), [n8n community check](https://community.n8n.io/t/reddit-rss-ends-nov-13-swap-the-rss-read-node-for-one-http-request-keep-everything-downstream/328311?tl=en)), [Arctic Shift impact thread](https://www.reddit.com/r/redditdev/comments/1x1wnld/reddit_api_shutdown_impact_on_tools_like_arctic/), [Pushshift alternatives overview](https://www.redditapis.com/blogs/best-pushshift-alternatives-2026)
- X: [API pricing](https://docs.x.com/x-api/getting-started/pricing)
- LinkedIn: [hiQ ruling summary](https://www.linkedin.com/blog/member/trust-and-safety/update-hi-q-legal-proceeding), [Ninth Circuit opinion](https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/18/17-16783.pdf)
- Hacker News Algolia API: [example usage and limits](https://stackoverflow.com/questions/35928272/algolia-hacker-news-search-api-browse-endpoint)
- GitHub Actions scheduling: [inactivity auto-disable](https://stackoverflow.com/questions/67184368/prevent-scheduled-github-actions-from-becoming-disabled), [troubleshooting guide](https://crondrive.com/guides/github-actions-schedule-not-running)
- Embedding models: [model ranking](https://supermemory.ai/blog/best-open-source-embedding-models-benchmarked-and-ranked/), [bge-small benchmark write-up](https://adityarajsingh.com/best-local-embedding-model/), [evaluate-on-your-corpus caution](https://medium.com/@saliimranz12/embedding-models-compared-what-actually-matters-for-rag-f17881893901)
- Second pass: [HelloInterview question database](https://www.hellointerview.com/community/questions), [HelloInterview Terms](https://www.hellointerview.com/terms), [InterviewSolver](https://interviewsolver.com/interview-questions), [GfG interview experiences](https://www.geeksforgeeks.org/interview-experiences/company-interview-corner/), [GitHub topic: interview-question-frequency](https://github.com/topics/interview-question-frequency), [GitHub Models retirement notice](https://docs.github.com/en/github-models), [Gemini API Additional Terms](https://aistudio.google.com/docs/terms), [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing), [Hugging Face dataset search](https://huggingface.co/datasets?search=interview)
- Claude models and pricing: Claude API reference as cached on 2026-11-03 (Haiku 5.5, Sonnet 5.5, Batches discount, structured outputs); re-check at build time.
